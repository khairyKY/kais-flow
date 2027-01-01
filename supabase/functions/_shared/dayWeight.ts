// How full a day is. Pure, no Deno APIs: the app (lib/dayWeight) and the desktop widgets' feed share it.
import { isPrayer } from './prayer.ts'
import { addDays, dateKey, wallToInstant } from './zone.ts'

export const DEFAULT_DAY_END = '23:00'
const MINUTE = 60_000
const DEFAULT_TASK_MINUTES = 30

export interface DayWeightEvent {
  id?: string
  seriesId?: string
  type?: string
  starts_at: string
  ends_at: string
  all_day: boolean
  task_id?: string | null
  title?: string
  busy?: boolean
  deleted_at?: string | null
}

export interface DayWeightTask {
  id: string
  duration_min?: number | null
  title?: string
  completed_at?: string | null
  status?: string
  deleted_at?: string | null
  slot_id?: string | null
  slot_date?: string | null
  scheduled_start?: string | null
}

interface Options {
  zone: string
  now?: Date
  dayEnd?: string
  doneTaskIds?: ReadonlySet<string>
}

export interface DayWeight {
  booked: number
  guessed: number
  grade: 'manageable' | 'heavy' | 'overloaded'
  reasons: { examToday: boolean; examTomorrow: boolean }
  left?: number
  free?: number
  over?: number
}

interface Interval {
  start: number
  end: number
}

const isRest = (title: string) => /^sleep$/iu.test(title.trim()) || isPrayer(title)
const examWord = /^(?:exams?|finals?|midterms?|(?:ال)?(?:امتحان|اختبار)(?:ات)?)$/iu
const prepVerb = /(?:^| )(?:study|studying|prep|prepare|preparing|revise|revising|review|reviewing|practi[cs]e|practi[cs]ing|register|registering|registration|solve|solving) (?:for|the|a)(?: |$)/iu
const prepStart = /^(?:study|studying|prep|prepare|preparing|revise|revising|revision|review|reviewing|practi[cs]e|practi[cs]ing|register|registering|registration|mock|past|sample|solve|solving|مراجعة|تحضير|استعداد)(?: (?:the|a|finals?))*$/iu
const prepAfter = /^(?:study|prep|preparation|revision|review|practice|registration|papers?|results?|مراجعة|تجريبي)$/iu

// "Final" is also an ordinary word: "Final project report" is work, "Crypto final" is an exam.
const finalWork = /^(?:projects?|drafts?|versions?|reports?|presentations?|touch(?:es)?|edits?|submissions?|deliver(?:y|ables?)|interviews?|meetings?|calls?|cuts?|designs?|match|games?|payments?|invoices?)$/iu

export function isExam(title: string): boolean {
  const words = title.normalize('NFKC').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}_]+/gu) ?? []
  return words.some((word, i) => {
    if (!examWord.test(word)) return false
    const before = words.slice(0, i).join(' ')
    if (prepStart.test(before) || prepVerb.test(before) || prepAfter.test(words[i + 1] ?? '')) return false
    return !/^finals?$/i.test(word) || (!examWord.test(words[i + 1] ?? '') && !words.slice(i + 1).some((next) => finalWork.test(next)))
  })
}

/** The first and last date a block covers. An all-day block's dates are in no zone, its end exclusive
 * (QuickCreate and a synced all-day event store T00:00Z); a timed one's are read on `zone`'s clock,
 * and a block ending exactly at midnight doesn't touch the day after. */
export function spanDays(e: { starts_at: string; ends_at: string; all_day: boolean }, zone: string): { first: string; last: string } {
  if (e.all_day) {
    const first = e.starts_at.slice(0, 10)
    const end = e.ends_at.slice(0, 10)
    return { first, last: end > first ? addDays(end, -1) : first }
  }
  const start = Date.parse(e.starts_at)
  const end = Math.max(start, Date.parse(e.ends_at) - 1)
  return { first: dateKey(new Date(start), zone), last: dateKey(new Date(end), zone) }
}

/** Duration of the union inside [from, to), in milliseconds. Blocks are sorted by start. */
function covered(blocks: readonly Interval[], from: number, to: number): number {
  let cursor = from
  let total = 0
  for (const block of blocks) {
    const start = Math.max(cursor, block.start)
    const end = Math.min(to, block.end)
    if (end <= start) continue
    total += end - start
    cursor = end
  }
  return total
}

/** Score one civil day. Pass calendar occurrences for this day and the next for exam detection,
 * and the open and finished tasks belonging to this day. Pass `now` for today's remaining capacity. */
export function dayWeight(day: string, events: readonly DayWeightEvent[], tasks: readonly DayWeightTask[], options: Options): DayWeight {
  return dayWeightDetails(day, events, tasks, options).weight
}

/** Also supplies the remaining blocks and estimates needed to project the ritual's finish time. */
export function dayWeightDetails(day: string, events: readonly DayWeightEvent[], tasks: readonly DayWeightTask[], { zone, now, dayEnd = DEFAULT_DAY_END, doneTaskIds }: Options) {
  const tomorrow = addDays(day, 1)
  const start = wallToInstant(day, 0, 0, zone).getTime()
  const end = wallToInstant(tomorrow, 0, 0, zone).getTime()
  const reasons = { examToday: false, examTomorrow: false }
  const blocks = []
  const bookedTasks = new Set<string>()
  const unplaced: { id: string; minutes: number }[] = []
  const from = now?.getTime()
  const slots = new Map<string, { start: number; end: number; used: number; open: typeof unplaced }[]>()
  for (const event of events) {
    if (event.deleted_at) continue
    const title = event.title ?? ''
    if (!event.task_id && isExam(title)) {
      const { first, last } = spanDays(event, zone)
      reasons.examToday ||= first <= day && day <= last
      reasons.examTomorrow ||= first <= tomorrow && tomorrow <= last
    }
    if (event.all_day || event.busy === false) continue
    const blockStart = Math.max(start, Date.parse(event.starts_at))
    const blockEnd = Math.min(end, Date.parse(event.ends_at))
    if (!(blockStart < blockEnd) || isRest(title)) continue
    blocks.push({ start: blockStart, end: blockEnd, taskId: event.task_id })
    if (event.task_id) bookedTasks.add(event.task_id)
    const slotId = event.seriesId ?? event.id
    const slotStart = Date.parse(event.starts_at)
    if (slotId && event.type === 'time_block') {
      const occurrence = { start: slotStart, end: Date.parse(event.ends_at), used: 0, open: [] }
      const previous = slots.get(slotId)
      if (previous) previous.push(occurrence)
      else slots.set(slotId, [occurrence])
    }
  }
  blocks.sort((a, b) => a.start - b.start)

  const done = new Set(doneTaskIds)
  let guessed = 0
  let looseMinutes = 0
  for (const task of tasks) {
    if (task.completed_at || task.status === 'done') done.add(task.id)
  }
  for (const task of tasks) {
    if (task.deleted_at || bookedTasks.has(task.id) || isPrayer(task.title ?? '')) continue
    const minutes = Math.max(0, task.duration_min ?? DEFAULT_TASK_MINUTES)
    if (task.duration_min == null) guessed++
    const scheduled = Date.parse(task.scheduled_start ?? '')
    const slot = task.slot_id ? slots.get(task.slot_id)?.find((occ) => scheduled >= occ.start && scheduled < occ.end
      && (!task.slot_date || dateKey(new Date(occ.start), zone) === task.slot_date)) : undefined
    if (slot) {
      slot.used += minutes
      if (!done.has(task.id)) slot.open.push({ id: task.id, minutes })
      continue
    }
    looseMinutes += minutes
    if (!done.has(task.id)) unplaced.push({ id: task.id, minutes })
  }
  for (const slot of [...slots.values()].flat()) {
    // The block itself is clipped above. Charge extra work once, on the occurrence's start day.
    if (slot.start >= start) looseMinutes += Math.max(0, slot.used - (slot.end - slot.start) / MINUTE)
    let coveredMinutes = Math.max(0, slot.end - Math.max(slot.start, from ?? slot.start)) / MINUTE
    for (const task of slot.open) {
      const minutes = Math.max(0, task.minutes - coveredMinutes)
      coveredMinutes = Math.max(0, coveredMinutes - task.minutes)
      if (minutes > 0) unplaced.push({ ...task, minutes })
    }
  }

  const booked = Math.round(covered(blocks, start, end) / MINUTE + looseMinutes)
  const grade = booked > 600 || (booked > 420 && reasons.examTomorrow) ? 'overloaded'
    : booked > 420 || reasons.examToday ? 'heavy' : 'manageable'
  const weight: DayWeight = { booked, guessed, grade, reasons }

  if (from === undefined || from < start || from >= end) return { weight, remaining: null }
  const [endHour, endMinute] = dayEnd.split(':').map(Number)
  const until = Math.min(end, wallToInstant(day, endHour, endMinute, zone).getTime())
  const ahead = blocks.filter((block) => block.end > from && (!block.taskId || !done.has(block.taskId)))
  const busyLeft = covered(ahead, from, end) / MINUTE
  const unplacedMinutes = unplaced.reduce((sum, task) => sum + task.minutes, 0)
  const free = (Math.max(0, until - from) - covered(blocks, from, until)) / MINUTE
  weight.left = Math.round(busyLeft + unplacedMinutes)
  weight.free = Math.round(free)
  weight.over = Math.round(Math.max(0, unplacedMinutes - free))
  const lastBlockEnd = ahead.reduce((latest, block) => Math.max(latest, block.end), from)
  return { weight, remaining: { unplaced, busyLeft: Math.round(busyLeft), lastBlockEnd } }
}
