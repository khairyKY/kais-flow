import { useEffect, useRef } from 'react'
import { breakDoneNotice, deliver, focusDoneNotice } from '../../../../supabase/functions/notify/copy.ts'
import { useTasks } from '../tasks/api'
import { useCalendarEvents } from '../calendar/api'
import { useStarEvents } from '../today/api'
import { legacyGoalId } from '../today/goalStore'
import { dayTop3 } from '../today/top3Order'
import { todayListTasks } from '../tasks/grouping'
import { useFocusStore } from '../focus/focusStore'
import { blockFor } from '../focus/focusPlan'
import { islandPush } from '../focus/island'
import { useAppSettings } from '../../lib/settings'
import { cairoDateKey } from '../../lib/dateShortcuts'
import { useAppZone } from '../../lib/appZone'
import { useIslandRev, useIslandSwitch } from './bridge'
import { native } from './native'

/**
 * The iPhone's focus island (the Dynamic Island and the Lock Screen), mounted once in the shell after WidgetBridge
 * — its first queue drain comes before the first push. Tells the shell where the session is on every change; the
 * shell counts by itself from there, so the ticking second isn't sent. Draws nothing.
 */
export function FocusIsland(): null {
  const zone = useAppZone()
  const { data: tasks = [] } = useTasks()
  const { data: events = [] } = useCalendarEvents()
  const { data: prefs } = useAppSettings()
  const settings = useFocusStore((s) => s.settings)
  const taskId = useFocusStore((s) => s.activeTask?.id ?? null)
  const island = useIslandSwitch((s) => s.on)
  const rev = useIslandRev((s) => s.rev)
  const visible = todayListTasks(tasks)
  const { data: stars = [] } = useStarEvents(visible.filter((t) => t.completed_at || t.top3).map((t) => t.id))
  const now = new Date()
  const queue = dayTop3(tasks, legacyGoalId(), stars, now)
    .filter((t) => !t.completed_at && t.id !== taskId)
    .slice(0, 3)
    .map((t) => ({ id: t.id, title: t.title, of: blockFor(t, events, settings, now).rounds }))
  const title = tasks.find((t) => t.id === taskId)?.title ?? ''
  const names = prefs?.lock_screen_names === true

  const send = useRef<() => void>(() => {})
  const last = useRef({ key: '', endsAt: 0 })
  send.current = () => {
    const at = Date.now()
    const f = useFocusStore.getState()
    const p = islandPush(f, at, { rev, title, queue, day: cairoDateKey(new Date(at)), names, island, notifyOver: false, notifyRest: false, quiet: false })
    // The end drifts by up to a second between reads of a whole-second clock: the same end, then.
    if (p.endsAt && Math.abs(p.endsAt - last.current.endsAt) <= 2000) p.endsAt = last.current.endsAt
    const end = new Date(p.endsAt || at)
    const over = deliver(focusDoneNotice(p.stretchMin, title, p.shortMin, prefs), prefs, end, zone)
    const rest = deliver(breakDoneNotice(p.n + 1, p.of, title, false, prefs), prefs, end, zone)
    Object.assign(p, { notifyOver: !!over, notifyRest: !!rest, quiet: !!(over ?? rest)?.silent })
    const key = JSON.stringify(p)
    if (key === last.current.key) return
    last.current = { key, endsAt: p.endsAt }
    native()?.setFocus?.(key)
  }

  // Every render (a task renamed, the Top 3, a switch) and every change of the timer; unchanged ones send nothing.
  useEffect(() => send.current())
  useEffect(() => {
    const again = () => {
      last.current.key = '' // coming or going: say it again, the shell may have been restarted
      send.current()
    }
    document.addEventListener('visibilitychange', again)
    const off = useFocusStore.subscribe(() => send.current())
    return () => {
      document.removeEventListener('visibilitychange', again)
      off()
    }
  }, [])
  return null
}
