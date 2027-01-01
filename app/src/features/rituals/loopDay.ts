import { cairoDateKey, zoneWallTimeToIso } from '../../lib/dateShortcuts'
import { appZone } from '../../lib/appZone'
import { LOOP_DAY_ROLLOVER_HOUR, loopDay } from '../../../../supabase/functions/_shared/zone.ts'
import type { ActivityLogEntry, Task } from '../../lib/types'
import { orderTop3 } from '../today/top3Order'

// ── Loop B (docs/DAILY-CYCLE.md): the pure half of "shutdown feeds the next Plan" and of
// "was the ritual finished today". No React, no Supabase — every function takes `now` or rows
// and returns plain data, so it is tested in three time zones. The hooks that fetch the rows and
// the writers that log them live in ./api.ts. ──

export type RitualKind = 'morning' | 'evening'

/** The hour the loop's day turns over on the user's clock (04:00). A shutdown at 00:30 still closes
 * the day you were living. One rule with notify's evening nudge: supabase/functions/_shared/zone.ts. */
export { LOOP_DAY_ROLLOVER_HOUR }

/** Most seeds a night can plant — the morning keeps a Top 3. */
export const MAX_SEEDS = 3

export const SEED_EVENT = 'ritual.seeded'
export const UNSEED_EVENT = 'ritual.unseeded'
export const FINISHED_EVENT = 'ritual.finished'

/** "YYYY-MM-DD" moved by `days` calendar days. Pure date math, read in UTC so no zone can shift it. */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The loop day `now` belongs to, as "YYYY-MM-DD" on the user's clock (lib/appZone.ts): the calendar
 * date, except that before 04:00 it is still the previous one — _shared/zone.ts `loopDay`, the rule
 * notify reads too. */
export function loopDayKey(now: Date): string {
  return loopDay(now, appZone())
}

/** `now` for the loop day's date math — Today's list, "Tomorrow", the review week: `now` itself from
 * 04:00; before 04:00, the day you are still living, as 23:59:59 on its date (user's clock). So a
 * Shut down at 00:30 sweeps that day's plate and rolls to the morning it seeds, not the one after. */
export function loopNow(now: Date): Date {
  const key = loopDayKey(now)
  if (key === cairoDateKey(now)) return now
  const [y, m, d] = key.split('-').map(Number)
  return new Date(zoneWallTimeToIso(appZone(), y, m, d, 23, 59, 59))
}

/** The instant the loop day `now` belongs to began: 04:00 on that date, on the user's clock. */
export function loopDayStartIso(now: Date): string {
  const [y, m, d] = loopDayKey(now).split('-').map(Number)
  return zoneWallTimeToIso(appZone(), y, m, d, LOOP_DAY_ROLLOVER_HOUR)
}

/** The morning an evening shutdown at `now` seeds: the loop day after this one.
 * 21:00 Sat → Sun; 00:30 Sun (still Saturday's loop day) → Sun, not Monday. */
export function seedTargetDate(now: Date): string {
  return addDaysToKey(loopDayKey(now), 1)
}

// ── Seeds: `ritual.seeded` / `ritual.unseeded`, entity = the task, one row per tap. ──

export interface SeedPayload {
  ritual: 'evening'
  /** The evening beat it came from — lets the Activity page's ritual copy read it as "tomorrow's seeds". */
  step: 'seeds'
  /** The loop day whose morning this seed pre-fills. */
  for_date: string
  /** The loop day it was planted on. */
  date: string
}

/** `forDate` defaults to the next morning (the evening's Tomorrow's 3); Today's day view plants for
 * the day it shows (features/today/dayView). */
export function seedPayload(now: Date, forDate: string = seedTargetDate(now)): SeedPayload {
  return { ritual: 'evening', step: 'seeds', for_date: forDate, date: loopDayKey(now) }
}

/** Task ids seeded for `forDate`, in the order they were (last) seeded. `rows` must be oldest
 * first, as the seeds query returns them; the last seed/unseed per task wins. Rows planted for
 * any other date are ignored, so an older night's seeds never pre-fill today. */
export function seededTaskIds(rows: readonly ActivityLogEntry[], forDate: string): string[] {
  const seeded = new Set<string>()
  for (const r of rows) {
    if (r.event_type !== SEED_EVENT && r.event_type !== UNSEED_EVENT) continue
    if (r.payload?.for_date !== forDate) continue
    seeded.delete(r.entity_id) // a re-seed moves to the back
    if (r.event_type === SEED_EVENT) seeded.add(r.entity_id)
  }
  return [...seeded]
}

/** The seeds that can still pre-fill a morning, in seeding order, at most three: the task still
 * exists, isn't in Trash and is still open. Done, cancelled and deleted seeds are skipped. */
export function liveSeeds(ids: readonly string[], tasks: readonly Task[]): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const out: Task[] = []
  for (const id of ids) {
    const t = byId.get(id)
    if (!t || t.deleted_at || t.status !== 'todo') continue
    out.push(t)
    if (out.length === MAX_SEEDS) break
  }
  return out
}

/** Replant a moved seed and put any still-planted later picks back after it, if a place is free. */
export function seedUndoOrder(task: Task, laterPicks: readonly Task[], seeded: readonly string[], tasks: readonly Task[]): Task[] {
  if (seeded.includes(task.id) || liveSeeds(seeded, tasks).length >= MAX_SEEDS) return []
  return [task, ...laterPicks.filter((pick) => seeded.includes(pick.id))]
}

/** The morning Top-3 step's starting selection: last night's seeds first, then whatever is
 * already starred and still open, up to three. A previous goal is offered separately unless seeded. */
export function morningPreselection(seeds: readonly Task[], tasks: readonly Task[], previousGoalId?: string): string[] {
  const picked: string[] = []
  const add = (t: Task) => {
    if (picked.length < MAX_SEEDS && !picked.includes(t.id)) picked.push(t.id)
  }
  seeds.forEach(add)
  const starred = tasks.filter((t) => t.id !== previousGoalId && t.top3 && t.status === 'todo' && !t.deleted_at)
  orderTop3(starred, null).forEach(add)
  return picked
}

/** What confirming a Top-3 selection changes. Unstars are listed first on purpose: applying
 * them before the stars keeps the three-star cap from refusing a pick. */
export function top3Diff(selected: readonly string[], tasks: readonly Task[]): { unstar: Task[]; star: Task[] } {
  const want = new Set(selected)
  const byId = new Map(tasks.map((t) => [t.id, t]))
  return {
    unstar: tasks.filter((t) => t.top3 && !want.has(t.id)),
    star: selected.map((id) => byId.get(id)).filter((t): t is Task => !!t && !t.top3 && t.status === 'todo' && !t.deleted_at),
  }
}

// ── Finished: `ritual.finished`, one row each time a ritual is walked to its end. ──

export interface FinishedPayload {
  ritual: RitualKind
  /** The loop day it finished on (Cairo, 04:00 rollover) — what "finished today" compares. */
  date: string
  /** The steps actually done on this run, in order (skipped steps are left out). */
  steps: string[]
}

export function finishedPayload(ritual: RitualKind, steps: readonly string[], now: Date): FinishedPayload {
  return { ritual, date: loopDayKey(now), steps: [...steps] }
}

/** True when `ritual` was walked to its end on the loop day `now` falls in. The evening one
 * finished at 23:10 still reads as finished at 00:30; at 04:00 the new day starts unfinished. */
export function ritualFinishedToday(rows: readonly ActivityLogEntry[], ritual: RitualKind, now: Date): boolean {
  const today = loopDayKey(now)
  return rows.some((r) => r.event_type === FINISHED_EVENT && r.payload?.ritual === ritual && r.payload?.date === today)
}

export function ritualsFinishedToday(rows: readonly ActivityLogEntry[], now: Date): Record<RitualKind, boolean> {
  return { morning: ritualFinishedToday(rows, 'morning', now), evening: ritualFinishedToday(rows, 'evening', now) }
}
