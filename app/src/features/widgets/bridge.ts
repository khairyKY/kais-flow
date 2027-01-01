import { create } from 'zustand'
import { queryClient } from '../../lib/queryClient'
import { openCapture } from '../command-bar/commandBarStore'
import { applyIslandSession, logFocusOnce, useFocusStore } from '../focus/focusStore'
import { fromIsland, islandExpired } from '../focus/island'
import { applyFocusCommand } from '../tray/focusChannel'
import { focusTarget } from '../tray/trayState'
import { goalIdOf } from '../today/top3Order'
import { legacyGoalId } from '../today/goalStore'
import { cachedStarEvents } from '../today/api'
import { toggleCompletion } from '../routines/api'
import { localDateKey } from '../routines/streaks'
import { native, setChatStarter } from './native'
import { parseQueue, type OpWrites, type WidgetOp } from './queue'
import type { CalendarEvent, Routine, RoutineCompletion, Task } from '../../lib/types'

// The home-screen ticks and taps (native/android/java/.../widgets): the ticks queued in the shell
// are applied here through the app's own writes (outbox, activity log); the taps that open the app
// (`?kfAction=`) run here. The bridge itself is ./native.

// ── "Hide titles on the home screen" — this device's widgets only ──

const HIDE_KEY = 'kf_widgets_hide_titles'
export const useHideTitles = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: (() => {
    try {
      return localStorage.getItem(HIDE_KEY) === '1'
    } catch {
      return false
    }
  })(),
  set: (on) => {
    try {
      localStorage.setItem(HIDE_KEY, on ? '1' : '0')
    } catch {
      /* this session only */
    }
    set({ on })
  },
}))

// ── "Focus in the Dynamic Island" — this iPhone only, on unless turned off ──

const ISLAND_OFF_KEY = 'kf_island_off'
export const useIslandSwitch = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: stored(ISLAND_OFF_KEY) !== '1',
  set: (on) => {
    store(ISLAND_OFF_KEY, on ? '0' : '1')
    set({ on })
  },
}))

/** The shell's last change of the round this page has applied: it ignores a push that hasn't seen its newest. */
const ISLAND_REV_KEY = 'kf_island_rev'
export const useIslandRev = create<{ rev: number }>(() => ({ rev: Number(stored(ISLAND_REV_KEY)) || 0 }))

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* this session only */
  }
}

/** A round on no task isn't logged, as on the Focus page. */
function logStretch(id: string, startMs: number, min: number, early: boolean): void {
  if (!id) return
  const task = queryClient.getQueryData<Task[]>(['tasks'])?.find((t) => t.id === id)
  logFocusOnce(startMs, { id, project_id: task?.project_id ?? null }, min, early)
  for (const k of ['time_entries', 'projects']) void queryClient.invalidateQueries({ queryKey: [k] })
}

// ── Home-screen ticks ──

/** The app's writes for the queue (the notification "Done" path for tasks). */
export function appWrites(completeTasks: OpWrites['completeTasks'], reminder: OpWrites['reminder']): OpWrites {
  return {
    completeTasks,
    reminder,
    checkRoutine: (id, at) => {
      const routine = queryClient.getQueryData<Routine[]>(['routines'])?.find((r) => r.id === id)
      const done = (queryClient.getQueryData<RoutineCompletion[]>(['routine_completions']) ?? []).some((c) => c.routine_id === id && c.completed_on === localDateKey(at))
      if (routine && !done) toggleCompletion(routine, at)
    },
    stopFocus: () => {
      const f = useFocusStore.getState()
      if (f.isRunning || (f.mode === 'pomodoro' && f.secondsLeft < f.settings.focusRoundMin * 60)) applyFocusCommand({ type: 'stop' })
    },
    logFocus: (op) => logStretch(op.id, op.at, op.min, op.early),
    focusState: (op, doneIds) => {
      const f = useFocusStore.getState()
      const now = Date.now()
      // It ran out on its way here: the page takes over a round that is done, so the page logs it.
      if (op.focus.phase === 'focus' && islandExpired(op.focus, now)) logStretch(op.focus.taskId, op.focus.startedAt, op.focus.stretchMin, false)
      // An idle page with nothing to end stays as it is (a stopwatch, a plan being made).
      const idle = op.focus.phase === 'idle' || op.focus.phase === 'finished'
      if (!(idle && f.mode === 'stopwatch')) {
        applyIslandSession(fromIsland(op, now, f.settings, {
          activeTask: f.activeTask,
          block: f.block,
          tasks: queryClient.getQueryData<Task[]>(['tasks']) ?? [],
          events: queryClient.getQueryData<CalendarEvent[]>(['calendar_events']) ?? [],
          doneIds,
        }), now)
      }
      store(ISLAND_REV_KEY, String(op.rev))
      useIslandRev.setState({ rev: op.rev })
    },
  }
}

export function takeQueue(): WidgetOp[] {
  return parseQueue(native()?.takeQueue())
}

// ── Widget taps that open the app (`?kfAction=`; notifications/actions.ts runs them) ──

/** Talk: the voice sheet (WidgetBridge draws it). */
export const useWidgetVoice = create<{ open: boolean }>(() => ({ open: false }))

/** The widget actions; false for anything that isn't one (the caller navigates instead). */
export function runWidgetAction(action: string, opts: { taskIds?: string[]; text?: string | null }, navigate: (to: string) => void): boolean {
  switch (action) {
    case 'capture':
      openCapture()
      return true
    case 'voice':
      useWidgetVoice.setState({ open: true })
      return true
    case 'paper':
      // A file input needs a tap of its own to open the camera, so Paper opens the capture sheet,
      // whose camera button is that tap.
      openCapture()
      return true
    case 'ask':
      setChatStarter(opts.text ?? null)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true }))
      return true
    case 'focus-start': {
      const tasks = queryClient.getQueryData<Task[]>(['tasks']) ?? []
      const picked = opts.taskIds?.[0] ? tasks.find((t) => t.id === opts.taskIds![0]) : undefined
      const target = picked ?? focusTarget(tasks, useFocusStore.getState().activeTask?.id ?? null, goalIdOf(tasks, legacyGoalId(), cachedStarEvents()))
      applyFocusCommand({ type: 'start', task: target && { id: target.id, project_id: target.project_id } })
      navigate('/focus')
      return true
    }
    case 'replan':
      navigate('/today?ritual=replan')
      return true
    case 'journal':
    case 'journal-voice':
      navigate('/journal')
      return true
    default:
      return false
  }
}
