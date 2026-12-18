import type { ActivityLogEntry, Task } from '../../lib/types'
import { dayTop3 } from '../today/top3Order'
import type { StarEvent } from '../today/top3Today'
import { loopDayKey, loopNow } from './loopDay'

export interface DailyGoalOutcome {
  taskId: string
  title: string
  status: 'achieved' | 'unfinished'
}

/** After midnight, a completion before the loop rolls belongs to the day being closed. */
export function shutdownGoal(tasks: readonly Task[], legacyGoal: string | null, stars: readonly StarEvent[], now: Date): Task | undefined {
  const day = loopDayKey(now)
  const closingTime = loopNow(now)
  const rows = tasks.flatMap((task) => {
    if (task.deleted_at) return []
    if (!task.completed_at) return [task]
    return loopDayKey(new Date(task.completed_at)) === day ? [{ ...task, completed_at: closingTime.toISOString() }] : []
  })
  const goal = dayTop3(rows, legacyGoal, stars, closingTime)[0]
  return goal && tasks.find((task) => task.id === goal.id)
}

export function goalOutcome(task: Task, day: string): DailyGoalOutcome {
  return {
    taskId: task.id,
    title: task.title,
    status: task.completed_at && loopDayKey(new Date(task.completed_at)) === day ? 'achieved' : 'unfinished',
  }
}

/** Closing again keeps the original result, even if the underlying task is later edited. */
export function closedGoal(rows: readonly ActivityLogEntry[]): DailyGoalOutcome | undefined {
  for (const row of rows) {
    const goal = row.payload?.goal as Partial<DailyGoalOutcome> | undefined
    if (goal && typeof goal.taskId === 'string' && typeof goal.title === 'string' && (goal.status === 'achieved' || goal.status === 'unfinished')) {
      return { taskId: goal.taskId, title: goal.title, status: goal.status }
    }
  }
}

/** The evening result takes precedence. Without it, the goal as the day left it (`liveGoalId`: the open
 * pick still ranked first, so a mid-day swap counts), and only then the morning's plan. */
export function previousGoal(rows: readonly ActivityLogEntry[], liveGoalId?: string): { taskId: string; source: 'evening' | 'live' | 'morning' } | undefined {
  const closed = closedGoal(rows)
  if (closed) return closed.status === 'unfinished' ? { taskId: closed.taskId, source: 'evening' } : undefined
  if (liveGoalId) return { taskId: liveGoalId, source: 'live' }

  const morning = rows.findLast((row) => row.payload?.ritual === 'morning')
  const taskId = morning?.payload?.plannedGoalId
  if (typeof taskId === 'string') return { taskId, source: 'morning' }
}
