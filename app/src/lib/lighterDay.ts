import { addDays } from '../components/pickerMath'
import { zoneTimeKey, zoneToIso } from '../features/calendar/eventTime'
import { dayBounds } from '../features/today/dayView'
import { zoneDateKey } from './dateShortcuts'
import { dayWeight, DEFAULT_DAY_END, isExam, type DayWeight } from './dayWeight'
import type { CalendarEvent, Task } from './types'

const MINUTE = 60_000
/** Another time for a moved block is looked for inside the waking day only, never at 3 AM. */
const GAP_FROM = '09:00'
const synced = new Set(['gcal', 'google', 'ics', 'classroom'])

interface Plan {
  day: string
  zone: string
  userId: string
  protectedIds: ReadonlySet<string>
  tasks: readonly Task[]
  tasksOn: (day: string) => readonly Task[]
  /** Visible occurrences, including draft times. */
  events: readonly CalendarEvent[]
  /** Calendar collisions can also include blocks that don't contribute to the load. */
  calendar?: readonly CalendarEvent[]
  /** Stored rows can reveal a series or a shared block outside the visible range. */
  rows: readonly CalendarEvent[]
}

type Time = Pick<CalendarEvent, 'starts_at' | 'ends_at'>

export type LighterDay =
  | { kind: 'fixed' | 'no-day' }
  | { kind: 'move'; task: Task; day: string; weight: DayWeight; time: Time | null; wasTimed: boolean; redates: boolean }

function timeOn(day: string, block: CalendarEvent, events: readonly CalendarEvent[], zone: string): Time | null {
  const { start, end } = dayBounds(day, zone)
  const duration = Date.parse(block.ends_at) - Date.parse(block.starts_at)
  if (duration <= 0) return null
  const clock = zoneTimeKey(new Date(block.starts_at), zone)
  const desired = Date.parse(zoneToIso(day, clock, zone))
  const busy = events
    .filter((e) => !e.all_day && !e.deleted_at && e.busy !== false)
    .map((e) => ({ start: Date.parse(e.starts_at), end: Date.parse(e.ends_at) }))
    .filter((e) => e.start < end.getTime() && e.end > start.getTime())
    .sort((a, b) => a.start - b.start)
  const span = (at: number) => ({ starts_at: new Date(at).toISOString(), ends_at: new Date(at + duration).toISOString() })
  if (desired >= start.getTime() && desired + duration <= end.getTime() && zoneTimeKey(new Date(desired), zone) === clock
    && !busy.some((e) => e.start < desired + duration && desired < e.end)) return span(desired)
  const until = Date.parse(zoneToIso(day, DEFAULT_DAY_END, zone))
  let at = Date.parse(zoneToIso(day, GAP_FROM, zone))
  for (const e of busy) {
    if (at + duration <= Math.min(e.start, until)) return span(at)
    at = Math.max(at, e.end)
  }
  return at + duration <= until ? span(at) : null
}

/** Find a single helpful move. Reweigh both days so overlaps, already-counted tasks and exams
 * use exactly the same rules as the displayed plan. */
export function lighterDay({ day, zone, userId, protectedIds, tasks, tasksOn, events, calendar = events, rows }: Plan): LighterDay | null {
  const source = tasksOn(day)
  const before = dayWeight(day, events, source, { zone })
  if (before.grade !== 'overloaded') return null
  const original = new Map(tasks.map((task) => [task.id, task]))
  const candidates = source.flatMap((task) => {
    const due = task.due_at ? zoneDateKey(new Date(task.due_at), zone) : null
    if (task.user_id !== userId || task.status !== 'todo' || task.completed_at || protectedIds.has(task.id)
      || task.recurrence_rule || task.deleted_at || task.someday || task.paused || isExam(task.title)
      || (task.external_ref && synced.has(task.external_ref.source)) || (due && due < day)) return []
    const linked = rows.filter((e) => e.task_id === task.id && !e.deleted_at)
    const fixed = (e: CalendarEvent) => e.source !== 'native' || !!(e.gcal_id || e.external_ref || e.shared_id || e.shared_with
      || e.shared_circle || e.recurrence_rule || e.seriesId || e.series_id) || isExam(e.title)
    const slot = task.slot_id && rows.find((e) => e.id === task.slot_id)
    if ((task.slot_id && (!slot || fixed(slot))) || (task.scheduled_start && !slot && !linked.length)
      || linked.length > 1 || linked.some((e) => fixed(e) || e.type !== 'task' || e.all_day)) return []
    const without = events.filter((e) => e.task_id !== task.id)
    const after = dayWeight(day, without, source.filter((t) => t.id !== task.id), { zone })
    const block = events.find((e) => e.task_id === task.id && e.id.startsWith('draft:')) ?? linked[0]
    const minutes = block ? (Date.parse(block.ends_at) - Date.parse(block.starts_at)) / MINUTE : task.duration_min ?? 30
    // The app keeps one date per task: "add for Saturday" and "due Saturday" are the same row. So a task
    // dated that day may be offered, after the undated ones, and the card says its date moves too.
    const redates = due === day
    return [{ task, due: redates ? null : due, redates, after, without, block, minutes }]
  })
  if (!candidates.length) return { kind: 'fixed' }
  const targets = Array.from({ length: 6 }, (_, i) => addDays(day, i + 1))
  const possible = candidates.flatMap(({ task, due, redates, after, without, block, minutes }) => {
    if (after.booked >= before.booked) return []
    const stored = original.get(task.id) ?? task
    const busy = block ? calendar.filter((event) => event.task_id !== task.id) : []
    const options = targets.flatMap((target): Extract<LighterDay, { kind: 'move' }>[] => {
      if (due && target > due) return []
      const time = block ? timeOn(target, block, busy, zone) : null
      // Without a time only the due date can say the day: never bring a real deadline forward for it.
      if (!time && due && target !== due) return []
      const nextEvents = time && block ? [...without, { ...block, ...time }] : without
      const nextTasks = [...tasksOn(target).filter((t) => t.id !== task.id), stored]
      const weight = dayWeight(target, nextEvents, nextTasks, { zone })
      return weight.grade === 'manageable' ? [{ kind: 'move', task: stored, day: target, weight, time, wasTimed: !!block, redates }] : []
    })
    options.sort((a, b) => a.weight.booked - b.weight.booked || a.day.localeCompare(b.day))
    return options.length ? [{ move: options[0], minutes, relieves: after.grade !== 'overloaded' }] : []
  })
  possible.sort((a, b) => Number(b.relieves) - Number(a.relieves) || Number(a.move.redates) - Number(b.move.redates) || (a.relieves ? a.minutes - b.minutes : b.minutes - a.minutes))
  return possible[0]?.move ?? { kind: 'no-day' }
}
