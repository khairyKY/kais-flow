import { addDays } from '../components/pickerMath'
import { zoneTimeKey, zoneToIso } from '../features/calendar/eventTime'
import { dayBounds } from '../features/today/dayView'
import { zoneDateKey } from './dateShortcuts'
import { dayWeight, DEFAULT_DAY_END, isExam, type DayWeight } from './dayWeight'
import { countsInPlan } from './dayPlan'
import { isPrayer } from './prayer'
import type { CalendarEvent, Task } from './types'
import { taskOnBlock } from '../../../supabase/functions/_shared/blockLength.ts'

const MINUTE = 60_000
/** Another time for a moved block is looked for inside the waking day only, never at 3 AM. */
const GAP_FROM = '09:00'
const synced = new Set(['gcal', 'google', 'ics', 'classroom'])

interface Plan {
  day: string
  zone: string
  userId: string
  protectedIds: ReadonlySet<string>
  sharedProjects?: ReadonlySet<string>
  picks?: ReadonlySet<string>
  carryOverFrom?: string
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
  | { kind: 'move'; task: Task; day: string; weight: DayWeight; before: DayWeight; sourceAfter: DayWeight; time: Time | null; wasTimed: boolean; redates: boolean; losesPick: boolean; lightest: boolean }

export function movableTask(task: Task, protectedIds: ReadonlySet<string>, sharedProjects?: ReadonlySet<string>): boolean {
  return countsInPlan(task) && task.status === 'todo' && !task.completed_at && !protectedIds.has(task.id)
    && !task.recurrence_rule && !isExam(task.title) && !isPrayer(task.title)
    && !(task.project_id && sharedProjects?.has(task.project_id))
    && !(task.external_ref && synced.has(task.external_ref.source))
}

export function movableBlock(event: CalendarEvent, sharedProjects?: ReadonlySet<string>): boolean {
  return event.source === 'native' && !event.deleted_at && !event.all_day
    && !(event.gcal_id || event.external_ref || event.shared_id || event.shared_with || event.shared_circle
      || event.recurrence_rule || event.seriesId || event.series_id || (event.project_id && sharedProjects?.has(event.project_id)))
    && !isExam(event.title)
}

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
export function lighterDay({ day, zone, userId, protectedIds, sharedProjects, picks, carryOverFrom, tasks, tasksOn, events, calendar = events, rows }: Plan): LighterDay | null {
  const source = tasksOn(day)
  const before = dayWeight(day, events, source, { zone })
  if (before.grade === 'manageable' || (before.grade === 'heavy' && !carryOverFrom)) return null
  if (source.length && source.every((task) => task.status === 'done' || task.completed_at)) return null
  const original = new Map(tasks.map((task) => [task.id, task]))
  const candidates = source.flatMap((task) => {
    const due = task.due_at ? zoneDateKey(new Date(task.due_at), zone) : null
    const carryOverPick = !!(carryOverFrom && picks?.has(task.id))
    const carried = carryOverPick && due === carryOverFrom
    if (task.user_id !== userId || !movableTask(task, protectedIds, sharedProjects) || (due && due < day && !carried)) return []
    const linked = rows.filter((e) => e.task_id === task.id && !e.deleted_at)
    const slot = task.slot_id && rows.find((e) => e.id === task.slot_id)
    if ((task.slot_id && (!slot || !movableBlock(slot, sharedProjects))) || (task.scheduled_start && !slot && !linked.length)
      || linked.length > 1 || linked.some((e) => {
        const blockDay = zoneDateKey(new Date(e.starts_at), zone)
        return !movableBlock(e, sharedProjects) || e.type !== 'task' || (blockDay !== day && !(carryOverPick && blockDay === carryOverFrom))
      })) return []
    const without = events.filter((e) => e.task_id !== task.id)
    const after = dayWeight(day, without, source.filter((t) => t.id !== task.id), { zone })
    const block = events.find((e) => e.task_id === task.id && e.id.startsWith('draft:')) ?? linked[0]
    const minutes = block ? (Date.parse(block.ends_at) - Date.parse(block.starts_at)) / MINUTE : task.duration_min ?? 30
    // The app keeps one date per task: "add for Saturday" and "due Saturday" are the same row. So a task
    // dated that day may be offered, after the undated ones, and the card says its date moves too.
    const redates = due === day || carried
    return [{ task, due: redates ? null : due, redates, after, without, block, minutes }]
  })
  if (!candidates.length) return { kind: 'fixed' }
  const targets = Array.from({ length: 6 }, (_, i) => {
    const target = addDays(day, i + 1)
    return { day: target, before: dayWeight(target, events, tasksOn(target), { zone }) }
  })
  const lightest = Math.min(...targets.map(({ before }) => before.booked))
  const possible = candidates.flatMap(({ task, due, redates, after, without, block, minutes }) => {
    if (after.booked >= before.booked) return []
    const stored = original.get(task.id) ?? task
    const busy = block ? calendar.filter((event) => event.task_id !== task.id) : []
    const options = targets.flatMap(({ day: target, before: beforeTarget }): Extract<LighterDay, { kind: 'move' }>[] => {
      if (due && target > due) return []
      const time = block ? timeOn(target, block, busy, zone) : null
      // Without a time only the due date can say the day: never bring a real deadline forward for it.
      if (!time && due && target !== due) return []
      const nextEvents = time && block ? [...without, { ...block, ...time }] : without
      const moved = time ? { ...stored, ...taskOnBlock(stored, time.starts_at, time.ends_at), slot_id: null, slot_date: null }
        : { ...stored, scheduled_start: null, scheduled_end: null, slot_id: null, slot_date: null }
      const nextTasks = [...tasksOn(target).filter((t) => t.id !== task.id), moved]
      const weight = dayWeight(target, nextEvents, nextTasks, { zone })
      return weight.grade === 'manageable' ? [{ kind: 'move', task: stored, day: target, weight, before: beforeTarget, sourceAfter: after,
        time, wasTimed: !!block, redates, losesPick: picks?.has(task.id) ?? false, lightest: beforeTarget.booked === lightest }] : []
    })
    options.sort((a, b) => a.weight.booked - b.weight.booked || a.day.localeCompare(b.day))
    const relieves = after.grade === 'manageable' || (before.grade === 'overloaded' && after.grade === 'heavy')
    return options.length ? [{ move: options[0], minutes, relieves }] : []
  })
  possible.sort((a, b) => Number(b.relieves) - Number(a.relieves) || Number(a.move.redates) - Number(b.move.redates) || (a.relieves ? a.minutes - b.minutes : b.minutes - a.minutes))
  return possible[0]?.move ?? { kind: 'no-day' }
}
