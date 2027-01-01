import { cairoWallTimeToIso } from '../../lib/dateShortcuts'
import { countsInPlan } from '../../lib/dayPlan'
import { isPrayer } from '../../lib/prayer'
import type { CalendarEvent, Task, TimeEntry } from '../../lib/types'
import { LOOP_DAY_ROLLOVER_HOUR } from './loopDay'

type ReportTask = Pick<Task, 'id' | 'title' | 'status' | 'deleted_at' | 'paused'> & Partial<Pick<Task, 'slot_id' | 'slot_date' | 'scheduled_start' | 'scheduled_end' | 'someday'>>
type ReportEvent = Pick<CalendarEvent, 'task_id' | 'starts_at' | 'ends_at' | 'all_day' | 'deleted_at'> & Partial<Pick<CalendarEvent, 'busy' | 'id' | 'seriesId' | 'type' | 'title'>>
type ReportEntry = Pick<TimeEntry, 'task_id' | 'started_at' | 'ended_at' | 'duration_min'>

interface Row {
  taskId: string
  title: string
  plannedMin: number
  realMin: number
  state: 'done' | 'worked' | 'unconfirmed'
}

interface TaskActivity {
  task: ReportTask
  blocks: { start: number; end: number }[]
  /** Its share of the Time slots holding it. */
  slotMs: number
  firstPlan: number
  firstEntry: number
  realMin: number
}

/** Report on a loop day. Pass occurrences already expanded by the calendar's expandEvents. */
export function planVsReal(day: string, events: readonly ReportEvent[], entries: readonly ReportEntry[], tasks: readonly ReportTask[]): {
  rows: Row[]; plannedMin: number; realMin: number; unplannedMin: number
} {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`)
  if (!Number.isFinite(utcMidnight) || new Date(utcMidnight).toISOString().slice(0, 10) !== day) {
    return { rows: [], plannedMin: 0, realMin: 0, unplannedMin: 0 }
  }
  const [y, m, d] = day.split('-').map(Number)
  const from = Date.parse(cairoWallTimeToIso(y, m, d, LOOP_DAY_ROLLOVER_HOUR))
  const to = Date.parse(cairoWallTimeToIso(y, m, d + 1, LOOP_DAY_ROLLOVER_HOUR))
  const byTask = new Map<string, TaskActivity>()
  for (const task of tasks) {
    if (!task.deleted_at && !isPrayer(task.title)) {
      byTask.set(task.id, { task, blocks: [], slotMs: 0, firstPlan: Infinity, firstEntry: Infinity, realMin: 0 })
    }
  }

  for (const event of events) {
    if (event.deleted_at || event.all_day || event.busy === false || !event.task_id) continue
    const activity = byTask.get(event.task_id)
    if (!activity || !countsInPlan(activity.task)) continue
    const start = Date.parse(event.starts_at)
    const end = Math.min(Date.parse(event.ends_at), to)
    if (end > Math.max(start, from)) {
      activity.blocks.push({ start, end })
      activity.firstPlan = Math.min(activity.firstPlan, start)
    }
  }

  // A task in a Time slot carries the whole slot's time, so its tasks share it evenly: the slot counts once.
  const slots = new Map<string, TaskActivity[]>()
  const excludedSlots = events.filter((event) => event.type === 'time_block' && (event.busy === false || event.all_day || event.deleted_at || isPrayer(event.title ?? '')))
  for (const activity of byTask.values()) {
    const { slot_id, slot_date } = activity.task
    const scheduled = Date.parse(activity.task.scheduled_start ?? '')
    if (slot_id && slot_date && countsInPlan(activity.task) && !excludedSlots.some((slot) =>
      slot_id === (slot.seriesId ?? slot.id) && scheduled >= Date.parse(slot.starts_at) && scheduled < Date.parse(slot.ends_at))) {
      const key = `${slot_id} ${scheduled}`
      slots.set(key, [...(slots.get(key) ?? []), activity])
    }
  }
  for (const held of slots.values()) {
    const start = Date.parse(held[0].task.scheduled_start ?? '')
    const ms = Math.min(Date.parse(held[0].task.scheduled_end ?? ''), to) - Math.max(start, from)
    if (!(ms > 0)) continue
    for (const activity of held) {
      activity.slotMs += ms / held.length
      activity.firstPlan = Math.min(activity.firstPlan, start)
    }
  }

  let realMin = 0
  let unplannedMin = 0
  for (const entry of entries) {
    const start = Date.parse(entry.started_at)
    const minutes = entry.duration_min
    if (!(start >= from && start < to) || !Number.isFinite(minutes) || minutes <= 0) continue
    if (entry.ended_at != null && !(Date.parse(entry.ended_at) >= start)) continue
    if (entry.task_id === null) {
      realMin += minutes
      unplannedMin += minutes
      continue
    }
    const activity = byTask.get(entry.task_id)
    if (!activity) continue
    activity.realMin += minutes
    activity.firstEntry = Math.min(activity.firstEntry, start)
    realMin += minutes
    if (activity.firstPlan === Infinity) unplannedMin += minutes
  }

  let plannedMin = 0
  const ordered: { row: Row; start: number }[] = []
  for (const activity of byTask.values()) {
    const { task, blocks, firstPlan, firstEntry, realMin: taskRealMin } = activity
    if (firstPlan === Infinity && !taskRealMin) continue
    blocks.sort((a, b) => a.start - b.start)

    // Sorted blocks let us count only the part of each one we haven't already covered.
    let coveredUntil = from
    let plannedMs = activity.slotMs
    for (const block of blocks) {
      if (block.end <= coveredUntil) continue
      plannedMs += block.end - Math.max(block.start, coveredUntil)
      coveredUntil = block.end
    }
    const taskPlannedMin = plannedMs / 60_000
    plannedMin += taskPlannedMin
    const row: Row = {
      taskId: task.id,
      title: task.title,
      plannedMin: taskPlannedMin,
      realMin: taskRealMin,
      state: task.status === 'done' ? 'done' : taskRealMin > 0 ? 'worked' : 'unconfirmed',
    }
    ordered.push({ row, start: firstPlan === Infinity ? firstEntry : firstPlan })
  }
  ordered.sort((a, b) => Number(b.row.plannedMin > 0) - Number(a.row.plannedMin > 0) || a.start - b.start)
  return { rows: ordered.map(({ row }) => row), plannedMin, realMin, unplannedMin }
}
