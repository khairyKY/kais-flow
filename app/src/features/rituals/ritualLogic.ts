import { cairoDateKey, tomorrowHint } from '../../lib/dateShortcuts'
import { cairoTimeKey, timeText, zoneTimeKey, zoneToIso } from '../calendar/eventTime'
import { appZone } from '../../lib/appZone'
import { clockText } from '../../lib/clock'
import { dayWeightDetails, type DayWeightEvent, type DayWeightTask } from '../../lib/dayWeight'
import { fromMin, toMin, type Busy } from '../../components/pickerMath'
import { filterByList } from '../tasks/grouping'
import { addDaysToKey, MAX_SEEDS, seedTargetDate } from './loopDay'
import type { InboxItem, Project, Task } from '../../lib/types'

// ── The pure half of Plan my day (Plan.dc.html 6a–6m) and Shut down (Shutdown.dc.html 8a–8h):
// which rows each section lists, the suggested times, the workload line, and what Close the day
// writes. No React, no Supabase; every clock rule reads Cairo's wall clock (B2), whatever the
// device zone. The screens (MorningRitual / EveningRitual) only render these. ──

/** The suggested-times day and its mini timeline: 09:00–18:00 Cairo (SCREENS §Plan ruling 5). */
export const DAY_FROM = 9 * 60
export const DAY_TO = 18 * 60

const dayNum = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86_400_000
/** Calendar days from key `a` to key `b` (positive = b is later). */
export const daysBetween = (a: string, b: string) => Math.round(dayNum(b) - dayNum(a))
const dueKey = (t: Task) => (t.due_at ? cairoDateKey(new Date(t.due_at)) : null)
const weekdayOf = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
const up15 = (m: number) => Math.ceil(m / 15) * 15

/** "2h 10m" · "45m" · "5h" — the spoken lengths on the workload line and the headers. */
export function span(min: number): string {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function spokenSpan(min: number): string {
  const rounded = Math.round(min)
  const hours = Math.floor(rounded / 60)
  const minutes = rounded % 60
  const words = []
  if (hours) words.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`)
  if (minutes || !hours) words.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`)
  return words.join(' and ')
}

type ShutdownPicks = { stars: string[] | null; rolled: Record<string, string | null> }

/** Moving a row out of tomorrow's plan clears the star and any Sweep roll for that task. */
export function shutdownPickMove(id: string, stars: string[], rolled: ShutdownPicks['rolled']) {
  const index = stars.indexOf(id)
  const previousDate = rolled[id]
  if (index < 0 && previousDate === undefined) return null
  return {
    remove(draft: ShutdownPicks): ShutdownPicks {
      const rolled = { ...draft.rolled }
      delete rolled[id]
      return { stars: (draft.stars ?? stars).filter((pick) => pick !== id), rolled }
    },
    restore(draft: ShutdownPicks): ShutdownPicks {
      const picks = [...(draft.stars ?? stars)].filter((pick) => pick !== id)
      if (index >= 0 && picks.length < MAX_SEEDS) picks.splice(index, 0, id)
      return { stars: picks, rolled: previousDate === undefined ? draft.rolled : { ...draft.rolled, [id]: previousDate } }
    },
  }
}

/** "Sun 27 Sep" on Cairo's calendar — the rituals' header date. */
export function headerDate(now: Date): string {
  const k = cairoDateKey(now)
  const d = new Date(`${k}T12:00:00Z`)
  return `${weekdayOf(k)} ${d.getUTCDate()} ${d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}`
}

/** Minutes since Cairo midnight. */
export const cairoMin = (d: Date) => {
  const [h, m] = cairoTimeKey(d).split(':').map(Number)
  return h * 60 + m
}

// ── Plan my day ──

export type CarryChoice = 'today' | 'tomorrow' | 'someday'
/** One Carry-over row in the draft: the due date it came in with (so "Overdue 64d" stays on the
 * row after its choice moved it) and the choice made, if any. */
export interface CarryEntry {
  id: string
  due: string | null
  choice?: CarryChoice
}

/** Carry-over = the open tasks strictly past their date (Tasks' Overdue list). The rows it opened
 * with stay listed (a choice moves a task off "overdue", but the row keeps showing the choice);
 * anything newly overdue joins at the end; done and deleted tasks leave. */
export function carryRows(tasks: readonly Task[], draft: readonly CarryEntry[], now: Date): CarryEntry[] {
  const open = new Map(tasks.filter((t) => t.status === 'todo').map((t) => [t.id, t]))
  const kept = draft.filter((e) => open.has(e.id))
  const known = new Set(draft.map((e) => e.id))
  const fresh = filterByList([...tasks], 'overdue', now).filter((t) => !known.has(t.id)).map((t) => ({ id: t.id, due: t.due_at ?? t.scheduled_start }))
  return [...kept, ...fresh]
}

/** "From yesterday" · "Overdue 64d" — how late a carried row came in. */
export function carryMeta(due: string | null, now: Date): string | null {
  if (!due) return null
  const days = daysBetween(cairoDateKey(new Date(due)), cairoDateKey(now))
  return days === 1 ? 'From yesterday' : days > 1 ? `Overdue ${days}d` : null
}

/** Pick your 3's rows (ruling 3–4): last night's seeds, then what's already starred, then what's
 * due today, then the rest of the week by date — never a carried row (it's starred in place), at
 * most `cap` rows but every pick always shown. */
export function pickCandidates(tasks: readonly Task[], seeds: readonly Task[], picks: readonly string[], carried: ReadonlySet<string>, now: Date, cap = 4): Task[] {
  const today = cairoDateKey(now)
  const open = tasks.filter((t) => t.status === 'todo' && !t.deleted_at && !t.someday && !carried.has(t.id))
  const byDue = (a: Task, b: Task) => (a.due_at ?? '').localeCompare(b.due_at ?? '')
  const week = filterByList([...open], 'week', now).sort(byDue)
  const ordered = [...new Map([...seeds, ...open.filter((t) => t.top3), ...week.filter((t) => dueKey(t) === today), ...week].filter((t) => !carried.has(t.id)).map((t) => [t.id, t])).values()]
  const shown = ordered.slice(0, cap)
  // A pick from further down (typed in, or picked from "All tasks") joins the end.
  const byId = new Map(open.map((t) => [t.id, t]))
  const extra = picks.filter((id) => !shown.some((t) => t.id === id)).map((id) => byId.get(id)).filter((t): t is Task => !!t)
  return [...shown, ...extra]
}

/** Pick your 3's search and "Show all" (Kai 2026-10-03: pick from every task without leaving Plan).
 * Every open task: the suggestions first, then the rest by due date (none last). A query keeps the
 * tasks whose title has every word, then those whose project name has them. */
export function searchOpen(tasks: readonly Task[], projects: readonly Pick<Project, 'id' | 'name'>[], suggested: readonly Task[], query: string): Task[] {
  const open = tasks.filter((t) => t.status === 'todo' && !t.deleted_at)
  const first = suggested.filter((s) => open.some((t) => t.id === s.id))
  const due = (t: Task) => (t.due_at ? Date.parse(t.due_at) : Infinity)
  const rest = open.filter((t) => !first.some((s) => s.id === t.id)).sort((a, b) => due(a) - due(b) || 0)
  const all = [...first, ...rest]
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return all
  const has = (s: string | undefined) => !!s && words.every((w) => s.toLowerCase().includes(w))
  const project = new Map(projects.map((p) => [p.id, p.name]))
  const byTitle = all.filter((t) => has(t.title))
  return [...byTitle, ...all.filter((t) => !byTitle.includes(t) && has(project.get(t.project_id ?? '')))]
}

/** A pick's time, as the user left it: a start (minutes into the Cairo day) + length, or null =
 * "No time" (the time picker's footer ghost). No entry = still just a suggestion. */
export interface Chosen {
  at: number | null
  dur: number
}

export interface PickIn {
  id: string
  dur: number
  /** The pick already has a block on today's calendar (minutes into the day). */
  booked?: { start: number; end: number }
}

export type SlotKind = 'suggested' | 'accepted' | 'booked' | 'untimed' | 'noslot'
export interface Slot {
  id: string
  kind: SlotKind
  start: number
  end: number
  /** The slot starts right as this calendar event ends ("after Deep work"). */
  after?: string
  /** Ends after 18:00 ("Runs past 18:00", amber). */
  late: boolean
}

/** Suggested times (ruling 5; Kai: the plan ALWAYS suggests times): each pick, in pick order, gets
 * the earliest free start on today's calendar from 09:00 (or the next quarter after `nowMin`),
 * before 18:00, that fits its length before the next busy block — past 18:00 only when nothing
 * follows it. Accepted, booked and earlier suggestions count as busy for the ones after. No start
 * left → "noslot" (the row turns into "Pick one"). */
export function suggestTimes(picks: readonly PickIn[], busy: readonly Busy[], chosen: Readonly<Record<string, Chosen>>, nowMin: number): Slot[] {
  const taken: { start: number; end: number; title?: string }[] = busy.map((b) => ({ ...b }))
  const out: Slot[] = []
  const late = (end: number) => end > DAY_TO
  // Fixed ones first (they hold their place whatever order), then the rest fill around them.
  for (const p of picks) {
    const c = chosen[p.id]
    if (p.booked) out.push({ id: p.id, kind: 'booked', ...p.booked, late: late(p.booked.end) })
    else if (c && c.at != null) {
      const before = busy.find((b) => b.end === c.at)
      out.push({ id: p.id, kind: 'accepted', start: c.at, end: c.at + c.dur, after: before?.title.split(' — ')[0], late: late(c.at + c.dur) })
      taken.push({ start: c.at, end: c.at + c.dur })
    } else if (c) out.push({ id: p.id, kind: 'untimed', start: 0, end: 0, late: false })
  }
  const from = Math.max(DAY_FROM, up15(nowMin))
  for (const p of picks) {
    if (out.some((s) => s.id === p.id)) continue
    const starts = [from, ...taken.map((b) => up15(b.end))].filter((s) => s >= from && s < DAY_TO).sort((a, b) => a - b)
    const start = starts.find((s) => !taken.some((b) => b.start < s + p.dur && b.end > s))
    if (start == null) {
      out.push({ id: p.id, kind: 'noslot', start: 0, end: 0, late: false })
      continue
    }
    const before = busy.find((b) => b.end === start)
    out.push({ id: p.id, kind: 'suggested', start, end: start + p.dur, after: before ? before.title.split(' — ')[0] : undefined, late: late(start + p.dur) })
    taken.push({ start, end: start + p.dur })
  }
  const order = new Map(picks.map((p, i) => [p.id, i]))
  return out.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
}

export interface Workload {
  text: string
  /** "5:30 PM", when anything is planned. */
  finish?: string
  /** Unplaced minutes that don't fit in today's free time. */
  over: number
}

interface WorkloadCalendar {
  events: readonly DayWeightEvent[]
  tasks: readonly DayWeightTask[]
  now: Date
  doneTaskIds: ReadonlySet<string>
}

/** The optional calendar supplies real instants for the ritual. The wall-minute inputs alone
 * describe an abstract day, as used by callers of the four-argument form. */
export function planWorkload(busy: readonly Busy[], picks: readonly PickIn[], slots: readonly Slot[], nowMin: number, calendar?: WorkloadCalendar): Workload {
  const zone = calendar ? appZone() : 'UTC'
  const day = calendar ? cairoDateKey(calendar.now) : '2000-01-01'
  const at = (minute: number) => zoneToIso(day, `${Math.floor(minute / 60)}:${minute % 60}`, zone)
  const now = calendar?.now ?? new Date(at(nowMin))
  const events = calendar?.events ?? workloadEvents(busy, picks, at)
  const tasks = calendar?.tasks ?? picks.map((pick) => ({ id: pick.id, duration_min: pick.dur }))
  const { weight, remaining } = dayWeightDetails(day, events, tasks, { zone, now, doneTaskIds: calendar?.doneTaskIds })
  const { left: planned, over = 0 } = weight
  if (!remaining || !planned) return { text: 'Nothing planned yet · the day is open', over }

  const placed = new Map(slots.filter((s) => s.kind === 'suggested' || s.kind === 'accepted').map((s) => [s.id, s]))
  const { unplaced, busyLeft } = remaining
  let lastEnd = remaining.lastBlockEnd
  let unplacedMinutes = 0
  for (const task of unplaced) {
    const slot = placed.get(task.id)
    if (slot) lastEnd = Math.max(lastEnd, Date.parse(at(slot.end)))
    else unplacedMinutes += task.minutes
  }
  const finishMin = toMin(zoneTimeKey(new Date(lastEnd + unplacedMinutes * 60_000), zone))
  const finish = Math.ceil(finishMin / 10) * 10
  if (over > 0 && unplaced.length > 0 && unplacedMinutes > 0 && slots.every((s) => s.kind === 'noslot' || s.kind === 'booked')) {
    const n = unplaced.length
    return { text: `~${span(busyLeft)} of meetings · ${n === 1 ? "the pick doesn't" : `the ${n} picks don't`} fit`, over }
  }
  return { text: `~${span(planned)} planned · you${over ? "'d" : "'ll"} finish around ${clockText(fromMin(finish))}`, finish: clockText(fromMin(finish)), over }
}

function workloadEvents(busy: readonly Busy[], picks: readonly PickIn[], at: (minute: number) => string): DayWeightEvent[] {
  const event = (block: { start: number; end: number }, taskId?: string, title?: string) => ({
    starts_at: at(block.start), ends_at: at(block.end), all_day: false, task_id: taskId, title,
  })
  const events = busy.map((block) => {
    const pick = picks.find((p) => p.booked?.start === block.start && p.booked.end === block.end)
    return event(block, pick?.id, block.title)
  })
  for (const pick of picks) {
    const block = pick.booked
    if (block && !events.some((e) => e.task_id === pick.id)) events.push(event(block, pick.id))
  }
  return events
}

/** What Start the day puts on the calendar (Kai 2026-10-03: no per-row ✓): every pick with a time,
 * suggested or set by you. "No time", no free slot, and a block already there are left alone. */
export const toPlace = (slots: readonly Slot[]): Slot[] => slots.filter((s) => s.kind === 'suggested' || s.kind === 'accepted')

/** The footer's mono status (6a/6b/6f): mid-way through deciding the carry-over, how many are
 * decided; otherwise the picks and how many will have a time once the day starts. */
export function planStatus(carry: readonly CarryEntry[], slots: readonly Slot[]): string {
  const decided = carry.filter((e) => e.choice).length
  if (decided > 0 && decided < carry.length) return `${decided} of ${carry.length} decided`
  const timed = slots.filter((s) => s.kind !== 'untimed' && s.kind !== 'noslot').length
  return slots.length > 0 ? `${slots.length} picked · ${timed} timed` : '0 picked'
}

/** A 4th star: the swap puts the new one in the last seat, the goal (first) always stays. */
export function withPick(picks: readonly string[], id: string): { picks: string[]; full: boolean } {
  if (picks.includes(id)) return { picks: picks.filter((p) => p !== id), full: false }
  if (picks.length < MAX_SEEDS) return { picks: [...picks, id], full: false }
  return { picks: [...picks], full: true }
}
export const swapIn = (picks: readonly string[], id: string): string[] => [...picks.slice(0, MAX_SEEDS - 1), id]

/** An inbox row's capture meta (ruling 7): "Voice · last night 23:10", "Typed · Fri". */
export function captureMeta(item: Pick<InboxItem, 'kind' | 'created_at'>, now: Date): string {
  const how = item.kind === 'voice' ? 'Voice' : item.kind === 'email' ? 'Email' : item.kind === 'github_issue' ? 'GitHub' : 'Typed'
  const at = new Date(item.created_at)
  const k = cairoDateKey(at)
  const days = daysBetween(k, cairoDateKey(now))
  const hhmm = timeText(at)
  const when =
    days <= 0 ? `today ${hhmm}` : days === 1 ? (cairoMin(at) >= 18 * 60 ? `last night ${hhmm}` : 'yesterday') : days < 7 ? weekdayOf(k) : `${Number(k.slice(8))} ${new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}`
  return `${how} · ${when}`
}

/** Plan my day's four sections, in order, as the morning ritual's logged steps (the ids the
 * activity log and the Today card already count — rituals/api RITUAL_STEP_COUNT). */
export const PLAN_STEPS = ['overdue', 'inbox', 'top3', 'block'] as const
export const SHUT_STEPS = ['sweep', 'line', 'seeds', 'goodnight'] as const
const STEP_NAME: Record<string, string> = { overdue: 'Carry-over', inbox: 'Inbox', top3: 'Pick your 3', block: 'Suggested times', sweep: 'Sweep', line: 'One line', seeds: "Tomorrow's 3", goodnight: 'Close the day' }

/** The Today card's Resume meta (6m): "~1 min left" · "Pick your 3 next". */
export function resumeMeta(kind: 'morning' | 'evening', logged: ReadonlySet<string>): string[] {
  const steps: readonly string[] = kind === 'morning' ? PLAN_STEPS : SHUT_STEPS
  const left = steps.filter((s) => !logged.has(s))
  const minutes = Math.max(1, Math.floor(((kind === 'morning' ? 3 : 2) * left.length) / steps.length))
  return left.length ? [`~${minutes} min left`, `${STEP_NAME[left[0]]} next`] : []
}

// ── Shut down ──

/** The Sweep's rows (ruling 1): today's plate still open (Today's own list: starred, scheduled
 * today or due by today), in the order first seen, plus every row touched on this screen — done
 * or rolled rows stay, showing the choice, so a second tap can take it back. */
export function sweepRows(tasks: readonly Task[], seen: readonly string[], touched: ReadonlySet<string>, now: Date): { rows: Task[]; seen: string[] } {
  const plate = filterByList([...tasks], 'today', now)
  const onPlate = new Set(plate.map((t) => t.id))
  const ids = [...seen, ...plate.map((t) => t.id).filter((id) => !seen.includes(id))]
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const rows = ids.map((id) => byId.get(id)).filter((t): t is Task => !!t && !t.deleted_at && (onPlate.has(t.id) || touched.has(t.id)))
  return { rows, seen: ids }
}

export interface Suggestion {
  task: Task
  why: string
}

/** Tomorrow's 3 suggestions (ruling 2): due tomorrow → today's leftovers (Top 3 first) → due later
 * this week. Leftovers read "Left today" even once rolled to tomorrow. The ruling's "→ starred"
 * step has nothing left to add: every open star is on today's plate (Today's own rule), so a
 * starred task is already a leftover. */
export function tomorrowSuggestions(tasks: readonly Task[], sweep: readonly Task[], now: Date, cap = 5): Suggestion[] {
  const today = cairoDateKey(now)
  const tomorrow = addDaysToKey(today, 1)
  const open = tasks.filter((t) => t.status === 'todo' && !t.deleted_at && !t.someday)
  const left = new Set(sweep.filter((t) => t.status === 'todo').map((t) => t.id))
  const out: Suggestion[] = []
  const add = (t: Task, why: string) => {
    if (!out.some((s) => s.task.id === t.id)) out.push({ task: t, why })
  }
  open.filter((t) => !left.has(t.id) && dueKey(t) === tomorrow).forEach((t) => add(t, 'Due tomorrow'))
  const leftovers = sweep.filter((t) => left.has(t.id) && !t.someday)
  ;[...leftovers.filter((t) => t.top3), ...leftovers.filter((t) => !t.top3)].forEach((t) => add(t, 'Left today'))
  open
    .filter((t) => {
      const k = dueKey(t)
      return !!k && k > tomorrow && daysBetween(today, k) < 7
    })
    .sort((a, b) => (a.due_at ?? '').localeCompare(b.due_at ?? ''))
    .forEach((t) => add(t, `Due ${weekdayOf(dueKey(t)!)}`))
  return out.slice(0, cap)
}

/** What Close the day writes (ruling 2): seed every star not yet seeded, take back seeds no longer
 * starred, and roll each starred Sweep row that is still open and not rolled to tomorrow 09:00. */
export function closeDay(stars: readonly string[], seeded: readonly string[], sweepOpen: ReadonlySet<string>): { seed: string[]; unseed: string[]; roll: string[] } {
  return {
    seed: stars.filter((id) => !seeded.includes(id)),
    unseed: seeded.filter((id) => !stars.includes(id)),
    roll: stars.filter((id) => sweepOpen.has(id)),
  }
}

/** "→ Mon 09:00" — a rolled Sweep row's meta. */
export const rolledMeta = (now: Date) => `→ ${tomorrowHint(now)}`

/** "Monday" — the morning these seeds pre-fill (the loop day after `now`'s, loopDay.ts). */
export function seedDayName(now: Date, style: 'long' | 'short' = 'long'): string {
  return new Date(`${seedTargetDate(now)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: style, timeZone: 'UTC' })
}
