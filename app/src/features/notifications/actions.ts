import { supabase } from '../../lib/supabase'
import { queryClient } from '../../lib/queryClient'
import { TASK_COLUMNS } from '../../lib/columns'
import { completeTaskWithUndo, moveToTomorrowWithUndo, remindAgainWithUndo } from '../tasks/api'
import { useFocusStore } from '../focus/focusStore'
import { BUNDLED_VERSION, openWhatsNew } from '../../lib/whatsNew'
import { native } from '../tray/native'
import { isCapacitorShell } from '../../lib/platform'
import { toastAction } from '../../lib/undo'
import { usePaperStore } from '../paper/paperStore'
import { playNotice } from './sounds'
import type { Task } from '../../lib/types'

// What a notification's buttons do (Tray and Notifications.dc.html 12k), wherever they were pressed:
// the service worker (public/sw-push.js — a message, or ?kfAction= on a fresh window), a Windows toast
// (src-tauri tray.rs → window.__kfNotifyAction) or a row in the in-app history (Activity). Every
// write is this window's own outbox write, so it is the signed-in user's, offline-safe and logged.

/** A reminder's snooze buttons (copy.ts reminderNotice): minutes until it reminds again. */
export const REMIND_AGAIN_MIN: Readonly<Record<string, number>> = { snooze10: 10, snooze60: 60 }

export interface NotificationAction {
  action: string
  kind?: string | null
  taskIds?: string[]
  url?: string
  /** When it was pressed (ms), if the app only hears of it later: the iPhone's buttons work with it closed. */
  at?: number
  /** 'whats-new': the version the toast was about. */
  version?: string
  /** A home-screen widget's text (Ask's chip). */
  text?: string | null
}

/** The action a fresh window was opened for (sw-push.js kfActionUrl), or null. */
export function actionFromSearch(search: string): NotificationAction | null {
  const q = new URLSearchParams(search)
  const action = q.get('kfAction')
  if (!action) return null
  const text = q.get('kfText')
  return { action, taskIds: (q.get('kfTasks') ?? '').split(',').filter(Boolean), ...(text ? { text } : {}) }
}

/** The same address without the action params, so a reload doesn't run it twice. */
export function withoutAction(path: string, search: string): string {
  const q = new URLSearchParams(search)
  q.delete('kfAction')
  q.delete('kfTasks')
  q.delete('kfText')
  const rest = q.toString()
  return rest ? `${path}?${rest}` : path
}

/** Rows from the cache, the rest from the server (a cold window may not have loaded tasks yet).
 * Throws when the server can't be read — the caller must not quietly drop the press. */
async function tasksById(ids: readonly string[] = []): Promise<Task[]> {
  const cached = queryClient.getQueryData<Task[]>(['tasks']) ?? []
  const found = cached.filter((t) => ids.includes(t.id))
  const missing = ids.filter((id) => !found.some((t) => t.id === id))
  if (missing.length === 0) return found
  const { data, error } = await supabase.from('tasks').select(TASK_COLUMNS).in('id', missing)
  if (error) throw error
  return [...found, ...((data ?? []) as unknown as Task[])]
}

/** The open tasks a Done / Tomorrow press is about, or null after saying it couldn't reach them — with
 * Try again, so the press isn't lost (a cold window offline, a blip). */
async function openTasksFor(a: NotificationAction, navigate: (to: string) => void): Promise<Task[] | null> {
  try {
    return (await tasksById(a.taskIds)).filter((t) => t.status !== 'done')
  } catch {
    toastAction('Couldn’t reach that task just now', 'Try again', () => void runNotificationAction(a, navigate))
    return null
  }
}

async function openPaperResults(captureId: string | undefined): Promise<void> {
  if (!captureId) return
  const { data } = await supabase.from('captures').select('id').eq('id', captureId).is('reviewed_at', null).maybeSingle()
  if (data) usePaperStore.getState().show({ kind: 'results', captureId })
}

export async function runNotificationAction(a: NotificationAction, navigate: (to: string) => void): Promise<void> {
  const focus = useFocusStore.getState()
  const pressed = new Date(a.at ?? Date.now())
  switch (a.action) {
    case 'done':
      for (const t of (await openTasksFor(a, navigate)) ?? []) completeTaskWithUndo(t)
      return
    case 'tomorrow': {
      const open = await openTasksFor(a, navigate)
      if (open?.length) moveToTomorrowWithUndo(open, pressed)
      return
    }
    case 'snooze10':
    case 'snooze60': {
      // Snooze (Kai 2026-10-17): the reminder again in 10 min / 1 hour — the task doesn't move.
      if (pressed.getTime() + REMIND_AGAIN_MIN[a.action] * 60_000 <= Date.now()) return // the phone has already reminded again
      const open = await openTasksFor(a, navigate)
      if (open?.length) remindAgainWithUndo(open, REMIND_AGAIN_MIN[a.action], pressed)
      return
    }
    case 'break':
      // The round's end already started the break when breaks auto-start; this makes sure it runs.
      if (focus.mode !== 'break') focus.setMode('break')
      if (!useFocusStore.getState().isRunning) useFocusStore.getState().togglePlay()
      return
    case 'keep':
      focus.setMode('pomodoro') // a fresh round on the same task
      useFocusStore.getState().togglePlay()
      return
    case 'focus_start': // the next round, after a break that didn't start it ("Break’s over")
      if (focus.mode !== 'pomodoro') focus.setMode('pomodoro')
      if (!useFocusStore.getState().isRunning) useFocusStore.getState().togglePlay()
      return
    case 'focus_stop':
      if (focus.isRunning) focus.togglePlay()
      useFocusStore.getState().resetRound()
      return
    case 'plan':
      navigate('/today?ritual=morning')
      return
    case 'shutdown':
      navigate('/today?ritual=evening')
      return
    case 'review':
      // Paper capture ready: the Inbox, with the page's results open while it still waits for review
      // (one reviewed since only lands on the Inbox — Review never adds its lines twice).
      navigate('/inbox')
      await openPaperResults(a.taskIds?.[0])
      return
    case 'whats-new':
      // The Windows "vX is out" toast's button (features/whats-new): bring the window forward, open the sheet.
      void native('tray_open')
      openWhatsNew(a.version ?? BUNDLED_VERSION)
      return
    case 'capture':
    case 'voice':
    case 'paper':
    case 'ask':
    case 'focus-start':
    case 'replan':
    case 'journal':
    case 'journal-voice':
      // The Android home-screen widgets' taps (features/widgets/bridge.ts), loaded when one comes.
      ;(await import('../widgets/bridge')).runWidgetAction(a.action, a, navigate)
      return
    default:
      navigate(a.url ?? '/today')
  }
}

/** iOS: the address a notification tap meant, when it cold-started the app (sw-push.js leaves it in Cache
 * Storage: WebKit can open a fresh window at / instead). Taken once; a stale one (over two minutes) is dropped. */
export async function takePendingLink(): Promise<string | null> {
  try {
    if (typeof caches === 'undefined') return null
    const cache = await caches.open('kf-pending')
    const hit = await cache.match('/kf-pending-link')
    if (!hit) return null
    await cache.delete('/kf-pending-link')
    const { url, at } = (await hit.json()) as { url?: string; at?: number }
    return typeof url === 'string' && url.startsWith('/') && Date.now() - (at ?? 0) < 120_000 ? url : null
  } catch {
    return null
  }
}

/** Mounted once in the app shell: notification buttons reach this window from the service worker,
 * a Windows toast, an Android notification, or the address a fresh window was opened at. */
export function installNotificationActions(navigate: (to: string) => void): () => void {
  const run = (a: NotificationAction) => void runNotificationAction(a, navigate)
  const fromUrl = actionFromSearch(location.search)
  if (fromUrl) {
    history.replaceState(history.state, '', withoutAction(location.pathname, location.search))
    run(fromUrl)
  } else
    void takePendingLink().then((to) => {
      if (to && to !== location.pathname + location.search) navigate(to)
    })
  const onMessage = (e: MessageEvent) => {
    if (e.data?.type === 'kf-notification-action') run(e.data as NotificationAction)
    // A push arriving while this window is on screen (sw-push.js): play the pack's sound, say if it did.
    if (e.data?.type === 'kf-notification-sound') void playNotice({ kind: e.data.kind, again: e.data.again, silent: false }).then((ok) => e.ports[0]?.postMessage(ok))
  }
  navigator.serviceWorker?.addEventListener('message', onMessage)
  const w = window as unknown as { __kfNotifyAction?: (action: string, payload: Omit<NotificationAction, 'action'>) => void }
  w.__kfNotifyAction = (action, payload) => run({ ...payload, action })
  let offAndroid: (() => void) | undefined
  let gone = false
  if (isCapacitorShell())
    void import('./android').then((m) => {
      if (!gone) offAndroid = m.onAndroidAction((action, payload) => run({ ...payload, action }))
    })
  return () => {
    gone = true
    offAndroid?.()
    navigator.serviceWorker?.removeEventListener('message', onMessage)
    delete w.__kfNotifyAction
  }
}
