import type { Task } from '../../lib/types'
import { afterFocusRound, blockFor, nextFocusCycle } from './focusPlan'
import type { FocusSettings, FocusState } from './focusStore'

// The iPhone's focus island: the shell (native/ios/App/RoundKeeper.swift) owns a running round while the page
// sleeps, the page owns it while it is open. Page → shell: islandPush. Shell → page: fromIsland (./focusStore's
// state after presses on the island, the Lock Screen or the notice). Pure; tested in ./island.test.ts.

export const ISLAND_PHASES = ['idle', 'focus', 'paused', 'over', 'rest', 'restOver', 'finished'] as const
type IslandPhase = (typeof ISLAND_PHASES)[number]

export interface IslandState {
  phase: IslandPhase
  taskId: string
  n: number
  of: number
  cycle: number
  startedAt: number
  endsAt: number
  left: number
  stretchMin: number
}

export interface IslandPush extends IslandState {
  v: 1
  rev: number
  phase: Exclude<IslandPhase, 'finished'>
  title: string
  focusMin: number
  shortMin: number
  longMin: number
  longEvery: number
  queue: { id: string; title: string; of: number }[]
  day: string
  names: boolean
  island: boolean
  notifyOver: boolean
  notifyRest: boolean
  quiet: boolean
}

export interface IslandStateOp {
  t: 'focus-state'
  id: ''
  at: number
  rev: number
  focus: IslandState
}

type Timer = Pick<FocusState, 'mode' | 'isRunning' | 'secondsLeft' | 'pomodoroStartIso' | 'stretchMin' | 'kept' | 'block' | 'currentRound' | 'settings' | 'activeTask' | 'restOver'>
type PushOptions = Pick<IslandPush, 'rev' | 'title' | 'queue' | 'day' | 'names' | 'island' | 'notifyOver' | 'notifyRest' | 'quiet'>

export function islandPush(f: Timer, now: number, options: PushOptions): IslandPush {
  const { focusRoundMin, shortBreakMin, longBreakMin, roundsBeforeLongBreak } = f.settings
  const whole = f.stretchMin ?? focusRoundMin
  const stretchMin = f.mode === 'pomodoro' ? Math.max(whole, Math.ceil(f.secondsLeft / 60)) : whole // "+5 min" makes it longer
  let phase: IslandPush['phase'] = 'idle'
  if (f.mode === 'pomodoro') {
    if (f.isRunning) phase = 'focus'
    else if (f.pomodoroStartIso || f.secondsLeft < whole * 60) phase = 'paused'
    else if (f.restOver) phase = 'restOver'
  } else if (f.mode === 'break' || f.mode === 'garden') {
    phase = f.mode === 'break' && f.isRunning ? 'rest' : 'over'
  }
  const focusing = phase === 'focus' || phase === 'paused'
  const n = Math.max(1, f.kept + (focusing ? 1 : 0))
  const taskId = f.activeTask?.id ?? ''
  return {
    ...options,
    v: 1,
    phase,
    taskId,
    title: taskId ? options.title.slice(0, 80) : '',
    n,
    of: Math.max(n, f.block?.rounds ?? roundsBeforeLongBreak),
    // After a break the page is already on the next round's place; the shell still stands on the one just kept.
    cycle: phase === 'restOver' ? (f.currentRound <= 1 ? roundsBeforeLongBreak : Math.min(f.currentRound - 1, roundsBeforeLongBreak)) : Math.min(f.currentRound, roundsBeforeLongBreak),
    startedAt: !focusing ? 0 : (f.pomodoroStartIso && Date.parse(f.pomodoroStartIso)) || Math.round(now - (stretchMin * 60 - f.secondsLeft) * 1000),
    endsAt: phase === 'focus' || phase === 'rest' ? now + f.secondsLeft * 1000 : 0,
    left: phase === 'paused' ? f.secondsLeft : 0,
    stretchMin,
    focusMin: focusRoundMin,
    shortMin: shortBreakMin,
    longMin: longBreakMin,
    longEvery: roundsBeforeLongBreak,
    queue: options.queue.filter((t) => t.id !== taskId).slice(0, 3).map((t) => ({ ...t, title: t.title.slice(0, 80) })),
  }
}

type IslandTask = Pick<Task, 'id' | 'title' | 'status' | 'project_id' | 'scheduled_start' | 'scheduled_end' | 'duration_min' | 'slot_id' | 'deleted_at'>
interface IslandContext {
  activeTask: FocusState['activeTask']
  block: FocusState['block']
  tasks: readonly IslandTask[]
  events: Parameters<typeof blockFor>[1]
  doneIds?: ReadonlySet<string>
}

export const islandExpired = (f: IslandState, now: number): boolean => (f.phase === 'focus' || f.phase === 'rest') && f.endsAt <= now

export function fromIsland(op: IslandStateOp, now: number, settings: FocusSettings, context?: IslandContext): Partial<FocusState> {
  const f = op.focus
  const idle = f.phase === 'idle' || f.phase === 'finished'
  const taskId = f.taskId || (idle ? context?.activeTask?.id ?? '' : '')
  const task = context?.tasks.find((t) => t.id === taskId && !t.deleted_at)
  const undone = !context?.doneIds?.has(taskId) && task?.status === 'todo'
  const activeTask = taskId && (idle ? undone : !task || undone)
    ? { id: taskId, project_id: task?.project_id ?? (context?.activeTask?.id === taskId ? context.activeTask.project_id : null) }
    : null
  const sameTask = (context?.activeTask?.id ?? '') === taskId
  const block = idle && taskId && !activeTask // ticked: its block goes with it
    ? null
    : sameTask && context?.block
      ? { ...context.block, rounds: f.of }
      : idle && !activeTask
        ? null
        : { ...blockFor(task ?? null, context?.events ?? [], settings, new Date(f.startedAt || op.at)), rounds: f.of }
  const nextCycle = nextFocusCycle(f.cycle, settings.roundsBeforeLongBreak)
  const breakType: 'short' | 'long' = f.cycle >= settings.roundsBeforeLongBreak ? 'long' : 'short'
  const full = settings.focusRoundMin * 60
  const breakFull = (breakType === 'long' ? settings.longBreakMin : settings.shortBreakMin) * 60
  const expired = islandExpired(f, now)
  const base = {
    mode: 'pomodoro' as const,
    activeTask, block, breakType,
    isRunning: false,
    kept: idle ? 0 : f.n,
    currentRound: idle ? 1 : f.cycle,
    secondsLeft: full,
    pomodoroStartIso: null,
    stretchMin: null,
    restOver: false,
  }
  if (f.phase === 'focus' || f.phase === 'paused') {
    if (expired) return { ...base, ...afterFocusRound({ ...base, kept: f.n - 1 }, settings, true) }
    return {
      ...base,
      isRunning: f.phase === 'focus',
      kept: f.n - 1,
      secondsLeft: f.phase === 'focus' ? Math.ceil((f.endsAt - now) / 1000) : f.left,
      pomodoroStartIso: f.startedAt ? new Date(f.startedAt).toISOString() : null,
      stretchMin: f.stretchMin,
    }
  }
  if (f.phase === 'restOver' || (f.phase === 'rest' && expired)) {
    return { ...base, restOver: true, currentRound: nextCycle }
  }
  if (f.phase === 'rest') return { ...base, mode: 'break', isRunning: true, secondsLeft: Math.ceil((f.endsAt - now) / 1000) }
  if (f.phase === 'over' && f.n < f.of) return { ...base, mode: 'break', secondsLeft: breakFull }
  return base
}
