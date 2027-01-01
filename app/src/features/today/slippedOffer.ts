import { zoneDateKey } from '../../lib/dateShortcuts'
import { FREE_TO } from '../../components/pickerMath'
import { queryClient } from '../../lib/queryClient'
import type { CalendarEvent, Project, Task, TimeEntry } from '../../lib/types'
import { expanded } from '../calendar/api'
import { zoneTimeKey } from '../calendar/eventTime'
import { eventWindow } from '../calendar/series'
import { draftReplan, type DraftMove } from '../rituals/draftReplan'
import { loopNow } from '../rituals/loopDay'
import { cachedStarEvents } from './api'
import { legacyGoalId } from './goalStore'
import { dayTop3 } from './top3Order'

/** A slip is a block at a time. The time is read as an instant: the server and the app write the same one differently. */
export function slippedKey(block: { id: string; starts_at: string }): string {
  return `${block.id}@${Date.parse(block.starts_at)}`
}

/** A fresh slip brings back the offer for all current slips. A dismissal lasts its loop day (`dayStart`, ms), not
 * "while it's slipped": just after a reload the saved cache can be older than the dismissal and show no slip at all. */
export function slippedOffer(slipped: readonly string[], remembered: readonly string[], dayStart: number) {
  const kept = remembered.filter((key) => Number(key.slice(key.lastIndexOf('@') + 1)) >= dayStart)
  const hidden = new Set(kept)
  return {
    remembered: kept.length === remembered.length ? remembered : kept,
    show: slipped.some((key) => !hidden.has(key)),
  }
}

export function slippedScheduleLine(destinations: readonly string[], now: Date, zone: string): string | null {
  if (!destinations.length || destinations.includes(zoneDateKey(now, zone))) return null
  const [hour, minute] = zoneTimeKey(now, zone).split(':').map(Number)
  return hour * 60 + minute >= FREE_TO ? 'Too late today · see later times' : 'Today is full · see later times'
}

export function slippedRows(events: CalendarEvent[], entries: TimeEntry[], tasks: Task[], projects: Project[] | undefined, now: Date, protectedIds: (string | null | undefined)[]) {
  const shared = new Set(projects?.filter((project) => project.shared_circle_id).map((project) => project.id))
  return draftReplan(events, entries, projects ? tasks : tasks.filter((task) => !task.project_id), now,
    new Set(protectedIds.filter((id): id is string => !!id)), shared)
}

export function cachedSlippedRows(clock: Date, zone: string, focusTask: string | null) {
  const events = queryClient.getQueryData<CalendarEvent[]>(['calendar_events'])
  const tasks = queryClient.getQueryData<Task[]>(['tasks'])
  const entries = queryClient.getQueryData<TimeEntry[]>(['time_entries'])
  if (!events || !tasks || !entries) return null
  const { from, to } = eventWindow(clock)
  const calendar = expanded(events, from.getTime(), to.getTime(), zone, false)
  const projects = queryClient.getQueryData<Project[]>(['projects'])
  const stars = cachedStarEvents()
  const goalIds = [clock, loopNow(clock)].map((at) => dayTop3(tasks, legacyGoalId(), stars, at)[0]?.id)
  return { calendar, rows: slippedRows(calendar, entries, tasks, projects, clock, [focusTask, ...goalIds]) }
}

export function selectedSlippedMoves(selected: (DraftMove & { to: NonNullable<DraftMove['to']> })[], current: NonNullable<ReturnType<typeof cachedSlippedRows>>, clock: Date, zone: string) {
  const byKey = new Map(current.rows.map((row) => [slippedKey(row.block), row]))
  return selected.flatMap(({ block, task, to }) => {
    const fresh = byKey.get(slippedKey(block))
    const start = Date.parse(to.starts_at)
    const end = Date.parse(to.ends_at)
    if (!fresh?.to || fresh.task.id !== task.id || Date.parse(fresh.block.ends_at) !== Date.parse(block.ends_at)
      || start < clock.getTime()
      || (fresh.task.due_at && zoneDateKey(new Date(start), zone) > zoneDateKey(new Date(fresh.task.due_at), zone))
      || current.calendar.some((e) => !e.deleted_at && !e.all_day && e.busy !== false && Date.parse(e.starts_at) < end && Date.parse(e.ends_at) > start)) return []
    return [{ block: fresh.block, to }]
  })
}
