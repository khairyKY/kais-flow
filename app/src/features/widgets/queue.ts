// The iPhone queues its reminder buttons here too (tomorrow, snooze10, snooze60; Done is a task tick).
// The ticks made on the home screen, as the Android shell queues them (widgets/Snap.java tick):
// pure, so the order and the rules are tested without the app's stores (./bridge applies them).

import { ISLAND_PHASES, type IslandState, type IslandStateOp } from '../focus/island'

interface HomeOp {
  t: 'task' | 'routine' | 'focus-stop' | 'focus-done'
  id: string
  at: number
}

export interface FocusLogOp {
  t: 'focus-log'
  id: string
  at: number
  min: number
  early: boolean
}

/** A reminder's button pressed with the app closed (notifications/actions.ts does it, as of `at`). */
export interface ReminderOp {
  t: 'tomorrow' | 'snooze10' | 'snooze60'
  /** The task, or a grouped reminder's tasks, comma-separated. */
  id: string
  at: number
}

export type WidgetOp = HomeOp | ReminderOp | FocusLogOp | IslandStateOp

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const int = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const timestamp = (value: unknown): value is number => int(value) && value <= 8.64e15

function isFocus(value: unknown): value is IslandState {
  if (!record(value)) return false
  const { phase, taskId, n, of, cycle, startedAt, endsAt, left, stretchMin } = value
  return ISLAND_PHASES.some((p) => p === phase) && typeof taskId === 'string'
    && int(n, 1) && int(of, n) && int(cycle, 1) && int(stretchMin, 1) && int(left)
    && timestamp(startedAt) && timestamp(endsAt)
    && ((phase === 'focus' || phase === 'rest') ? endsAt > 0 : endsAt === 0)
}

function isOp(value: unknown): value is WidgetOp {
  if (!record(value) || typeof value.id !== 'string' || !timestamp(value.at)) return false
  switch (value.t) {
    case 'task':
    case 'routine':
    case 'tomorrow':
    case 'snooze10':
    case 'snooze60':
      return !!value.id
    case 'focus-stop':
    case 'focus-done':
      return true
    case 'focus-log':
      return value.at > 0 && int(value.min, 1) && typeof value.early === 'boolean'
    case 'focus-state':
      return value.id === '' && int(value.rev, 1) && isFocus(value.focus)
    default:
      return false
  }
}

export function parseQueue(raw: string | null | undefined): WidgetOp[] {
  try {
    const ops = JSON.parse(raw ?? '[]') as unknown
    return Array.isArray(ops) ? ops.filter(isOp) : []
  } catch {
    return []
  }
}

export interface OpWrites {
  completeTasks(ids: string[]): void
  reminder(op: ReminderOp): void
  checkRoutine(id: string, at: Date): void
  stopFocus(): void
  logFocus(op: FocusLogOp): void
  focusState(op: IslandStateOp, doneIds: ReadonlySet<string>): void
}

/** Applies the queued ticks in order: tasks done, routines checked (never unchecked — a tick on the
 * home screen only ever checks), the focus round stopped or finished. */
export function applyOps(ops: readonly WidgetOp[], w: OpWrites): void {
  let newest: IslandStateOp | undefined
  for (const op of ops) if (op.t === 'focus-state' && (!newest || op.rev >= newest.rev)) newest = op
  const doneIds = new Set<string>()
  for (const op of ops) {
    if (op.t === 'task') {
      w.completeTasks([op.id])
      doneIds.add(op.id)
    }
    else if (op.t === 'routine' && op.id) w.checkRoutine(op.id, new Date(op.at || Date.now()))
    else if (op.t === 'focus-stop') w.stopFocus()
    else if (op.t === 'focus-done') {
      w.stopFocus()
      if (op.id && op.id !== 'round') {
        w.completeTasks([op.id])
        doneIds.add(op.id)
      }
    }
    else if (op.t === 'tomorrow' || op.t === 'snooze10' || op.t === 'snooze60') w.reminder(op)
    else if (op.t === 'focus-log') w.logFocus(op)
    else if (op.t === 'focus-state' && op === newest) w.focusState(op, doneIds)
  }
}

