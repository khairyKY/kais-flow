import { appZone } from '../../lib/appZone'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { movableBlock, movableTask } from '../../lib/lighterDay'
import type { CalendarEvent, Task, TimeEntry } from '../../lib/types'
import { nextFreeSlot } from '../calendar/replan'
import { loopDayStartIso } from './loopDay'

export interface DraftMove {
  task: Task
  block: CalendarEvent
  to: { starts_at: string; ends_at: string } | null
}

export function canRefitSlip(task: Task, block: CalendarEvent, startsAt: string, zone: string, sameDayOnly: boolean): boolean {
  const slippedDay = zoneDateKey(new Date(block.starts_at), zone)
  const destination = zoneDateKey(new Date(startsAt), zone)
  const dueDay = task.due_at && zoneDateKey(new Date(task.due_at), zone)
  return (!sameDayOnly || destination === slippedDay) && (!dueDay || dueDay <= slippedDay || destination <= dueDay)
}

interface SlippedBlock {
  task: Task
  block: CalendarEvent
  start: number
  end: number
}

const MINUTE_MS = 60_000

/** Propose moves for missed blocks in the current loop day. Pass already-expanded calendar events. */
export function draftReplan(
  events: readonly CalendarEvent[],
  entries: readonly Pick<TimeEntry, 'task_id' | 'started_at' | 'duration_min'>[],
  tasks: readonly Task[],
  now: Date,
  protectedIds: ReadonlySet<string> = new Set(),
  sharedProjects?: ReadonlySet<string>,
  goalIds: ReadonlySet<string> = new Set(),
): DraftMove[] {
  const nowMs = now.getTime()
  const dayStart = Date.parse(loopDayStartIso(now))
  const handled = new Set<string>()
  for (const entry of entries) {
    if (entry.task_id && entry.duration_min > 0 && Date.parse(entry.started_at) >= dayStart) handled.add(entry.task_id)
  }
  for (const event of events) {
    if (event.task_id && !event.deleted_at && Date.parse(event.ends_at) > nowMs) handled.add(event.task_id)
  }

  const eligible = new Map<string, Task>()
  for (const task of tasks) {
    if (handled.has(task.id) || !movableTask(task, protectedIds, sharedProjects)) continue
    if (task.slot_id && Date.parse(task.scheduled_end ?? '') > nowMs) continue
    eligible.set(task.id, task)
  }

  const latest = new Map<string, SlippedBlock>()
  for (const block of events) {
    if (!block.task_id || block.type !== 'task' || !movableBlock(block, sharedProjects)) continue
    const task = eligible.get(block.task_id)
    if (!task) continue
    const start = Date.parse(block.starts_at)
    const end = Date.parse(block.ends_at)
    if (!(start >= dayStart && end <= nowMs && end > start)) continue
    const previous = latest.get(task.id)
    if (!previous || start > previous.start || (start === previous.start && block.id.localeCompare(previous.block.id) < 0)) {
      latest.set(task.id, { task, block, start, end })
    }
  }

  const rows = [...latest.values()].sort((a, b) => a.start - b.start || a.block.id.localeCompare(b.block.id))
  if (!rows.length) return []

  // The slot finder works in whole minutes. Reserve enough space for seconds and keep the exact duration in the draft.
  const searchFrom = new Date(Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS)
  const zone = appZone()
  const calendar = events.map((event) => {
    const end = Date.parse(event.ends_at)
    return end > nowMs && !event.all_day && end % MINUTE_MS !== 0
      ? { ...event, ends_at: new Date(Math.ceil(end / MINUTE_MS) * MINUTE_MS).toISOString() }
      : event
  })
  return rows.map(({ task, block, start, end }) => {
    const duration = end - start
    const slot = nextFreeSlot(calendar, searchFrom, Math.ceil(duration / MINUTE_MS))
    if (!slot || !canRefitSlip(task, block, slot.starts_at, zone, goalIds.has(task.id))) return { task, block, to: null }
    calendar.push({ ...block, ...slot, busy: true })
    const to = { starts_at: slot.starts_at, ends_at: new Date(Date.parse(slot.starts_at) + duration).toISOString() }
    return { task, block, to }
  })
}
