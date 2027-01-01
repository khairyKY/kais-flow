import { addDays, fromMin } from '../components/pickerMath'
import { dayBounds, isOnDay } from '../features/today/dayView'
import { zoneToIso } from '../features/calendar/eventTime'
import { appZone } from './appZone'
import type { DayWeight } from './dayWeight'
import type { CalendarEvent, Task } from './types'

export function planningDays(today: string, selected: string): string[] {
  const start = selected >= today && selected <= addDays(today, 6) ? today : selected
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export const countsInPlan = (task: Pick<Task, 'status' | 'deleted_at' | 'paused'> & { someday?: boolean }) =>
  !task.deleted_at && !task.someday && !task.paused && task.status !== 'cancelled'

/** Picks and dated work share a single membership rule, including for drafts. */
export function plannedTasks(day: string, tasks: readonly Task[], picks: readonly string[], zone: string): Task[] {
  const picked = new Set(picks)
  const byId = new Map<string, Task>()
  for (const task of tasks) {
    if (countsInPlan(task) && (picked.has(task.id) || isOnDay(task, day, zone))) byId.set(task.id, task)
  }
  return [...byId.values()]
}

export function plannedEvents(events: readonly CalendarEvent[], tasks: readonly Task[]): CalendarEvent[] {
  const excluded = new Set(tasks.filter((task) => !countsInPlan(task)).map((task) => task.id))
  return events.filter((event) => !event.task_id || !excluded.has(event.task_id))
}

export interface DraftTime {
  id: string
  start: number
  end: number
}

export function planTime(day: string, minute: number, zone = appZone()): string {
  return zoneToIso(addDays(day, Math.floor(minute / 1440)), fromMin(minute), zone)
}

/** A chosen time stands in for the task's estimate on the day. An existing booking on the day wins,
 * just as it does in the ritual's time picker. */
export function draftBlocks(day: string, picks: readonly Task[], times: readonly DraftTime[], events: readonly CalendarEvent[], zone: string): CalendarEvent[] {
  const { start, end } = dayBounds(day, zone)
  const byId = new Map(picks.map((task) => [task.id, task]))
  const booked = new Set(events
    .filter((event) => !event.deleted_at && !event.all_day && Date.parse(event.starts_at) < end.getTime() && Date.parse(event.ends_at) > start.getTime())
    .map((event) => event.task_id))
  return times.flatMap((time) => {
    const task = byId.get(time.id)
    if (!task || booked.has(task.id)) return []
    booked.add(task.id)
    const starts_at = planTime(day, time.start, zone)
    const ends_at = planTime(day, time.end, zone)
    return [{
      id: `draft:${task.id}`, task_id: task.id, title: task.title, starts_at, ends_at,
      type: 'task', source: 'native', all_day: false, busy: true,
      gcal_id: null, gcal_etag: null, color: null, created_at: starts_at, updated_at: starts_at,
    }]
  })
}

export function hoursText(minutes: number): string {
  return (Math.round(minutes / 6) / 10).toString()
}

export function examLoadReason({ booked, reasons }: DayWeight): string | null {
  if (booked > 420 && booked <= 600 && reasons.examTomorrow) return 'exam the next day'
  return booked <= 420 && reasons.examToday ? 'exam that day' : null
}

export function weekdayName(day: string, weekday: 'short' | 'long', locale = 'en') {
  return new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
}

export function guessedText(guessed: number) {
  return `${guessed} ${guessed === 1 ? 'task' : 'tasks'} counted as 30 min`
}
