import { completeTaskWithUndo } from '../tasks/api'
import { queryClient } from '../../lib/queryClient'
import type { Task } from '../../lib/types'
import { focusIsland } from '../widgets/native'
import { logFocusOnce, useFocusStore } from './focusStore'

/** Done on the focus task — the Focus page's ✓ and the pill's. A running round logs the minutes it ran
 * (they were spent; Undo keeps them), then the task is checked with the usual toast + Undo and the round resets. */
export function checkOffFocus(task: Task): void {
  const { mode, isRunning, secondsLeft, pomodoroStartIso, stretchMin, settings, resetRound } = useFocusStore.getState()
  // On the iPhone a held round counts too, as Done on the island does.
  if (mode === 'pomodoro' && (isRunning || (focusIsland() && pomodoroStartIso))) {
    const elapsedMin = Math.ceil(((stretchMin ?? settings.focusRoundMin) * 60 - secondsLeft) / 60)
    if (elapsedMin > 0) logFocusOnce(pomodoroStartIso ? Date.parse(pomodoroStartIso) : Date.now(), task, elapsedMin, true)
  }
  // Polish F2a: "Done" toast + Undo, like every other check.
  completeTaskWithUndo(task)
  resetRound()
  for (const k of ['tasks', 'time_entries', 'projects']) void queryClient.invalidateQueries({ queryKey: [k] })
}
