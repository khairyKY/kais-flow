import { Fragment, createElement, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { create } from 'zustand'
import { breakDoneNotice, deliver, focusDoneNotice, inQuietHours, isPaused, type NoticePrefs } from '../../../../supabase/functions/notify/copy.ts'
import { queryClient } from '../../lib/queryClient'
import { appZone } from '../../lib/appZone'
import { useClockStore } from '../../lib/clock'
import { useSyncStatus } from '../../components/syncQueue'
import { useAppSettings, updateAppSetting } from '../../lib/settings'
import { useFocusStore } from '../focus/focusStore'
import { KIND_HUE } from '../calendar/blockHue'
import { legacyGoalId } from '../today/goalStore'
import { goalIdOf } from '../today/top3Order'
import { cachedStarEvents } from '../today/api'
import { useMinuteNow } from '../today/useMinuteNow'
import { useCommandBarStore } from '../command-bar/commandBarStore'
import { useProjects } from '../projects/api'
import { useInteractions, usePeople } from '../people/api'
import { useRitualFinishedRows, useReviewClosedRows } from '../rituals/api'
import { useCalendarEvents, useCalendarRows } from '../calendar/api'
import { useTasks } from '../tasks/api'
import { installNotificationActions } from '../notifications/actions'
import { lookingHere, noticePrefs, showLocal, tellSyncProblem } from '../notifications/local'
import { NO_INCIDENT, syncIncidentStep } from '../notifications/syncIncident'
import { localPlan, type Planned } from '../notifications/plan'
import { breakEnded } from '../notifications/breakEnd'
import { playNotice } from '../notifications/sounds'
import { isCapacitorShell } from '../../lib/platform'
import { applyFocusCommand, serveFocus } from './focusChannel'
import { focusIsland } from '../widgets/native'
import { isTauri, native, readTrayShown } from './native'
import { applyCaptureShortcut } from './captureShortcut'
import { deepLinkRoute } from './deepLink'
import { focusMenuLabel, focusTarget, pauseMenuLabel, pauseUntil, trayIconState, trayMenuState, trayNow } from './trayState'
import { SIGNED_OUT } from './menuRows'
import type { ActivityLogEntry, CalendarEvent, Interaction, Person, Project, Routine, RoutineCompletion, Task } from '../../lib/types'

// The app's half of the tray and of local notifications, mounted once in the main window's shell
// (AppLayout). Everywhere: notification buttons land here (actions.ts), a finished focus round
// says so when nobody is looking, and the tray windows' focus mirror is served. In the Windows app also:
// the K's state and menu rows (the native menu's labels, menu B's state), the menus' actions
// (window.__kfTray), and the reminders and rituals while it runs. In the Android app: the OS's notification schedule (notifications/android.ts).

/** "Something needs you": a reminder fired here and nobody has looked since. */
const useNeedsYou = create<{ on: boolean }>(() => ({ on: false }))

const prefs = (): NoticePrefs => noticePrefs()

const REMINDED_KEY = 'kf_reminded'
function reminded(): string[] {
  try {
    return JSON.parse(localStorage.getItem(REMINDED_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** What this device would notify in (from, to], from what it holds (notifications/plan.ts); null
 * while tasks haven't loaded yet. */
function planFor(from: Date, to: Date, now: Date): Planned[] | null {
  const tasks = queryClient.getQueryData<Task[]>(['tasks'])
  // Projects still loading: wait one sweep, so "09:50 · Car" doesn't go out as "09:50".
  // Review closes still loading: wait too, or a closed week's reminder goes out once on start-up.
  if (!tasks || queryClient.getQueryState(['projects'])?.status === 'pending' || queryClient.getQueryState(['activity_log', 'review_closed'])?.status === 'pending') return null
  const projects = queryClient.getQueryData<Project[]>(['projects']) ?? []
  return localPlan({
    tasks,
    events: queryClient.getQueryData<CalendarEvent[]>(['calendar_events']), // event reminders (0077)
    projects,
    routines: queryClient.getQueryData<Routine[]>(['routines']),
    completions: queryClient.getQueryData<RoutineCompletion[]>(['routine_completions']),
    people: queryClient.getQueryData<Person[]>(['people']),
    interactions: queryClient.getQueryData<Interaction[]>(['interactions']),
    finished: queryClient.getQueryData<ActivityLogEntry[]>(['activity_log', 'ritual_finished']), // Shut down quiets that evening's nudge
    // A closed review week sends no reminder: this query's rows, and any this device's Weekly review / Today folded in since.
    reviewRows: [...(queryClient.getQueryData<ActivityLogEntry[]>(['activity_log', 'review_closed']) ?? []), ...queryClient.getQueriesData<ActivityLogEntry[]>({ queryKey: ['activity_log', 'review_week'] }).flatMap(([, rows]) => rows ?? [])],
    prefs: prefs(),
    from,
    to,
    now,
    zone: appZone(),
  })
}

/** The Windows app's own sweep (WebView2 has no Web Push): every 30s, the reminders and rituals
 * that came due. False while tasks haven't loaded yet — the window it covers waits for them. */
function sweepDue(from: Date, now: Date): boolean {
  const plan = planFor(from, now, now)
  if (!plan) return false
  const seen = reminded()
  const due = plan.filter((p) => !seen.includes(p.key))
  if (due.length === 0) return true
  try {
    localStorage.setItem(REMINDED_KEY, JSON.stringify([...seen, ...due.map((p) => p.key)].slice(-100)))
  } catch {
    /* worst case one repeats after a restart */
  }
  if (due.some((p) => p.notice.kind === 'task_reminder')) useNeedsYou.setState({ on: true })
  for (const p of due) void showLocal(p.notice)
  return true
}

const activeTaskTitle = (t: { id: string } | null): string | null => (t ? queryClient.getQueryData<Task[]>(['tasks'])?.find((x) => x.id === t.id)?.title ?? null : null)

/** The Android app: hands the next week to the OS (notifications/android.ts) — and, while a
 * focus round runs with the app in the background, its "minutes tended" at the round's end. A week,
 * not 3 days (notif 2026-10-26): the phone only re-plans when the app runs, so after 3 days unopened
 * even the digest and the nudge stopped. */
const ANDROID_DAYS = 7
function scheduleOnAndroid(): void {
  const now = new Date()
  const plan = planFor(now, new Date(now.getTime() + ANDROID_DAYS * 86_400_000), now)
  if (!plan) return
  const f = useFocusStore.getState()
  const hidden = document.visibilityState === 'hidden' && !focusIsland() // the iPhone's shell plans the timer's own (widgets/FocusIsland)
  if (hidden && f.isRunning && f.mode === 'break') {
    // The break's end, timed like the round's: "Back to it" / "Break’s over" (copy.ts breakDoneNotice).
    const at = new Date(now.getTime() + f.secondsLeft * 1000)
    const next = f.currentRound >= f.settings.roundsBeforeLongBreak ? 1 : f.currentRound + 1
    const notice = deliver(breakDoneNotice(next, f.block?.rounds ?? f.settings.roundsBeforeLongBreak, activeTaskTitle(f.activeTask), f.settings.autoStartNextRound, prefs()), prefs(), at, appZone())
    if (notice) plan.push({ key: notice.tag, at, notice })
  }
  if (hidden && f.isRunning && f.mode === 'pomodoro') {
    const at = new Date(now.getTime() + f.secondsLeft * 1000)
    const task = activeTaskTitle(f.activeTask)
    const breakMin = f.currentRound >= f.settings.roundsBeforeLongBreak ? f.settings.longBreakMin : f.settings.shortBreakMin
    const notice = deliver(focusDoneNotice(f.settings.focusRoundMin, task, breakMin, prefs()), prefs(), at, appZone())
    if (notice) plan.push({ key: notice.tag, at, notice })
  }
  void import('../notifications/android').then((m) => m.scheduleAndroid(plan))
}

/** "25 minutes tended ✿" when a round runs out, "Break’s over" when a break does — unless someone is
 * looking at the app (then, for the break, just its sound: the pack's break_end). */
function watchFocusDone(): () => void {
  return useFocusStore.subscribe((s, prev) => {
    if (breakEnded(prev, s)) {
      const notice = deliver(breakDoneNotice(s.currentRound, s.block?.rounds ?? s.settings.roundsBeforeLongBreak, activeTaskTitle(prev.activeTask), s.isRunning, prefs()), prefs(), new Date(), appZone())
      if (notice && (lookingHere() || !focusIsland())) void (lookingHere() ? playNotice(notice) : showLocal(notice))
      return
    }
    // Only tick() moves a running round at its last second into a break or the garden — or, a block's
    // last round (focus D3), into done for the day (kept goes up, no break).
    if (!(prev.mode === 'pomodoro' && prev.isRunning && prev.secondsLeft <= 1 && (s.mode !== 'pomodoro' || s.kept > prev.kept)) || lookingHere() || focusIsland()) return
    const task = activeTaskTitle(prev.activeTask)
    const breakMin = s.breakType === 'long' ? s.settings.longBreakMin : s.settings.shortBreakMin
    const now = new Date()
    const notice = deliver(focusDoneNotice(prev.settings.focusRoundMin, task, breakMin, prefs()), prefs(), now, appZone())
    if (notice) void showLocal(notice)
  })
}

/** A CSS colour (a --blk-* token or a hex) as #rrggbb, read off the page; `dark` re-reads it when the theme flips. */
function hexOf(color: string, dark: boolean): string | null {
  void dark
  if (typeof document === 'undefined') return null
  const probe = document.createElement('span')
  probe.style.color = color
  document.body.append(probe)
  const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g)
  probe.remove()
  return rgb && rgb.length >= 3 ? `#${rgb.slice(0, 3).map((n) => Math.round(+n).toString(16).padStart(2, '0')).join('')}` : null
}

function startOrStopFocus(): void {
  const f = useFocusStore.getState()
  if (f.isRunning || (f.mode === 'pomodoro' && f.secondsLeft < f.settings.focusRoundMin * 60)) return applyFocusCommand({ type: 'stop' })
  const tasks = queryClient.getQueryData<Task[]>(['tasks']) ?? []
  const target = focusTarget(tasks, f.activeTask?.id ?? null, goalIdOf(tasks, legacyGoalId(), cachedStarEvents()))
  applyFocusCommand({ type: 'start', task: target && { id: target.id, project_id: target.project_id } })
}

function togglePause(): void {
  const until = prefs()?.notify_paused_until
  updateAppSetting('notify_paused_until', until && new Date(until).getTime() > Date.now() ? null : new Date(Date.now() + 3_600_000).toISOString())
}

/** Menu B's Pause ▸ 30 minutes / 1 hour / Until tomorrow, and Resume (the native menu keeps its toggle). */
function pauseFromMenu(arg: string): void {
  if (arg === 'resume') return updateAppSetting('notify_paused_until', null)
  const choice = arg.slice('pause:'.length)
  if (choice === '30' || choice === '60' || choice === 'tomorrow') updateAppSetting('notify_paused_until', pauseUntil(choice, new Date()))
}

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return dark
}

/** The Windows/Android planner's birthdays read people and their interactions ("Last spoke 12 days
 * ago") from the cache; with Birthday on, they're loaded whatever page is open. */
function PeopleForBirthdays(): null {
  usePeople()
  useInteractions()
  return null
}

/** The planner's evening nudge stays quiet once Shut down is done (A29): it reads the `ritual.finished`
 * rows from the cache, so they're loaded whatever page is open. */
function ShutDownForNudge(): null {
  useRitualFinishedRows()
  useReviewClosedRows()
  return null
}

/** Event reminders (0077) read the calendar rows from the cache, so they're loaded whatever page is open. */
function EventsForReminders(): null {
  useCalendarRows()
  return null
}

/** Menu B's header and rows (tray.rs keeps it for the menu window): what's on now or next, and
 * notifications paused — and, while this is mounted, that the signed-in app can run its rows. */
function MenuForTray(): null {
  const { data: settings } = useAppSettings()
  const { data: events = [] } = useCalendarEvents()
  const { data: tasks = [] } = useTasks()
  const now = useMinuteNow()
  const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id))
  const menu = JSON.stringify(trayMenuState(trayNow(events, (id) => done.has(id), now), settings?.notify_paused_until, now))
  useEffect(() => void native('tray_menu', { menu }), [menu])
  // Signed out (the shell unmounts): only Open and Quit.
  useEffect(() => () => void native('tray_menu', { menu: JSON.stringify(SIGNED_OUT) }), [])
  return null
}

/** Rendered once in the main window's shell. A component of its own, so the timer's every-second
 * tick re-renders only this, never the shell. */
export function TrayBridge() {
  const navigate = useNavigate()
  useProjects() // a notice names its task's project ("09:50 · Car"), whatever page is open
  useEffect(() => installNotificationActions(navigate), [navigate])
  useEffect(() => watchFocusDone(), [])
  useEffect(() => serveFocus(), [])

  // ── the Windows app only ──
  const tauri = isTauri()
  useEffect(() => {
    if (!tauri) return
    void native('tray_shown', { shown: readTrayShown() })
    applyCaptureShortcut() // this device's quick-capture shortcut (the popup itself is its own window)
    // kaisflow:// links (src-tauri capture.rs): the link waits in Rust until this signed-in shell can run it.
    const w = window as unknown as { __kfTray?: (arg: string | { open: string }) => void; __kfDeepLink?: () => void }
    const takeLink = () =>
      void native<string | null>('deep_link_take').then((url) => {
        const route = url ? deepLinkRoute(url) : null
        if (route) navigate(route)
      })
    w.__kfDeepLink = takeLink
    takeLink()
    w.__kfTray = (arg) => {
      if (typeof arg === 'object') return navigate(arg.open)
      if (arg === 'seen') useNeedsYou.setState({ on: false })
      else if (arg === 'capture') useCommandBarStore.getState().setOpen(true)
      else if (arg === 'focus') startOrStopFocus()
      else if (arg === 'pause') togglePause()
      else if (arg === 'resume' || arg.startsWith('pause:')) pauseFromMenu(arg)
      else if (arg === 'settings') navigate('/settings')
    }
    const seen = () => useNeedsYou.setState({ on: false })
    window.addEventListener('focus', seen)
    let from = new Date(Date.now() - 10 * 60_000)
    const sweep = () => {
      const now = new Date()
      if (sweepDue(from, now)) from = now
    }
    sweep()
    const id = window.setInterval(sweep, 30_000)
    return () => {
      delete w.__kfTray
      delete w.__kfDeepLink
      window.removeEventListener('focus', seen)
      window.clearInterval(id)
    }
  }, [tauri, navigate])

  // ── the Android app only: keep the OS's schedule in step with the data ──
  const android = isCapacitorShell()
  useEffect(() => {
    if (!android) return
    void import('../notifications/android').then((m) => m.androidPermission(true)).then(scheduleOnAndroid) // Android 13+ asks once
    let timer = 0
    const soon = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(scheduleOnAndroid, 1500)
    }
    const watched = new Set(['tasks', 'calendar_events', 'projects', 'app_settings', 'routines', 'routine_completions', 'people', 'interactions'])
    const offCache = queryClient.getQueryCache().subscribe((e) => {
      const [table, sub] = e.query.queryKey
      if (e.type === 'updated' && (watched.has(String(table)) || (table === 'activity_log' && (sub === 'ritual_finished' || sub === 'review_closed' || sub === 'review_week')))) soon()
    })
    const offFocus = useFocusStore.subscribe((s, prev) => {
      if (s.isRunning !== prev.isRunning || s.mode !== prev.mode) soon()
    })
    // The wording of every scheduled notice follows the clock switch: replan when it flips.
    const offClock = useClockStore.subscribe((s, prev) => {
      if (s.hour24 !== prev.hour24) soon()
    })
    // Straight away: going to the background is the moment a running round's end gets scheduled.
    document.addEventListener('visibilitychange', scheduleOnAndroid)
    return () => {
      window.clearTimeout(timer)
      offCache()
      offFocus()
      offClock()
      document.removeEventListener('visibilitychange', scheduleOnAndroid)
    }
  }, [android])

  const { data: settings } = useAppSettings()
  const now = useMinuteNow()
  const focus = {
    mode: useFocusStore((s) => s.mode),
    isRunning: useFocusStore((s) => s.isRunning),
    secondsLeft: useFocusStore((s) => s.secondsLeft),
    roundMin: useFocusStore((s) => s.settings.focusRoundMin),
  }
  // Kai 2026-10-07: the K flipped to its offline look for every write's second or two in flight. It
  // follows the topbar's calm status now — only a slow, offline or not-saved write changes it.
  const sync = useSyncStatus().view
  // Sync problem (12k): stuck changes, said once per incident when nobody's looking (syncIncident.ts).
  const incident = useRef(NO_INCIDENT)
  useEffect(() => {
    const step = syncIncidentStep(incident.current, sync, now.getTime(), lookingHere())
    incident.current = step.memory
    if (step.notice) tellSyncProblem(step.notice)
  }, [sync, now])
  const state = trayIconState({
    focus,
    needsYou: useNeedsYou((s) => s.on),
    offline: sync.kind === 'offline',
    waiting: sync.kind === 'syncing' || sync.kind === 'parked' ? Math.max(1, sync.n) : 0,
    quiet: inQuietHours(settings, now, appZone()) || isPaused(settings, now),
  })
  const dark = useSystemDark()
  const focusLabel = focusMenuLabel(focus)
  const pauseLabel = pauseMenuLabel(settings?.notify_paused_until, now)
  // Focus D3: while a round runs the K becomes a small square in the block's colour, its tip the block and the bud.
  const block = useFocusStore((s) => s.block)
  const kept = useFocusStore((s) => s.kept)
  const focusing = state.startsWith('focus')
  const focusColor = focusing ? hexOf(block?.color ?? KIND_HUE.task.c, dark) : null
  const focusTip = focusing && block ? `${block.title} · bud ${Math.min(kept + 1, block.rounds)} of ${block.rounds} · ${Math.max(1, Math.ceil(focus.secondsLeft / 60))} min left` : null
  useEffect(() => {
    if (tauri) void native('tray_set', { state, dark, focusLabel, pauseLabel, focusColor, focusTip })
  }, [tauri, state, dark, focusLabel, pauseLabel, focusColor, focusTip])
  if (!tauri && !android) return null
  return createElement(Fragment, null, createElement(ShutDownForNudge), createElement(EventsForReminders), settings?.birthday_on ? createElement(PeopleForBirthdays) : null, tauri ? createElement(MenuForTray) : null)
}
