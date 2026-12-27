import { completeTaskWithUndo } from '../tasks/api'
import { logTimeEntry } from '../projects/api'
import { queryClient } from '../../lib/queryClient'
import type { Task } from '../../lib/types'
import { useFocusStore } from './focusStore'

/** Done on the focus task — the Focus page's ✓ and the pill's. A started round logs the minutes it ran
 * (they were spent; Undo keeps them), then the task is checked with the usual toast + Undo and the round resets. */
export function checkOffFocus(task: Task): void {
  const focus = useFocusStore.getState()
  const elapsedMin = Math.ceil(focus.elapsedSec() / 60)
  if (focus.pomodoroStartIso && elapsedMin > 0) logTimeEntry(task.project_id, task.id, 'Focused block (task completed)', elapsedMin, focus.pomodoroStartIso)
  focus.harvest(task)
  // Polish F2a: "Done" toast + Undo, like every other check.
  completeTaskWithUndo(task)
  for (const k of ['tasks', 'time_entries', 'projects']) void queryClient.invalidateQueries({ queryKey: [k] })
}
