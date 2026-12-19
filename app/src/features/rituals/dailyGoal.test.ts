import { describe, expect, it } from 'vitest'
import type { ActivityLogEntry, Task } from '../../lib/types'
import { closedGoal, goalOutcome, previousGoal, shutdownGoal } from './dailyGoal'

const task = (id: string, patch: Partial<Task> = {}) => ({
  id, title: id, status: 'todo', top3: true, top3_rank: 1, ...patch,
}) as Task
const ritualEvent = (payload: ActivityLogEntry['payload']): ActivityLogEntry => ({
  id: 'entry', event_type: 'ritual.finished', entity_type: 'ritual', entity_id: 'daily-ritual',
  created_at: '2026-12-04T19:00:00Z', payload,
})

describe('daily goal at shutdown (Africa/Cairo)', () => {
  it('keeps a goal ticked at 00:30 on the day being closed, ahead of another open pick', () => {
    const finished = task('daily milestone', { top3: false, status: 'done', completed_at: '2026-12-04T22:30:00Z' })
    const other = task('other', { top3_rank: 2 })
    const now = new Date('2026-12-04T23:00:00Z')

    expect(shutdownGoal([other, finished], null, [], now)).toBe(finished)
    expect(goalOutcome(finished, '2026-12-04').status).toBe('achieved')
    expect(goalOutcome(finished, '2026-12-05').status).toBe('unfinished')
    expect(shutdownGoal([other, finished], null, [], new Date('2026-12-05T02:00:00Z'))).toBe(other)
  })

  it('keeps a milestone separate from its parent task', () => {
    const parent = task('study chapter', { top3: false, top3_rank: null })
    const milestone = task('solve one example', { parent_task_id: parent.id })
    const goal = shutdownGoal([parent, milestone], null, [], new Date('2026-12-04T19:00:00Z'))

    expect(goalOutcome(goal!, '2026-12-04')).toEqual({ taskId: milestone.id, title: milestone.title, status: 'unfinished' })
    expect(parent.status).toBe('todo')
  })

  it('keeps the first recorded result when the task later finishes or shutdown is repeated', () => {
    const unfinished = goalOutcome(task('study'), '2026-12-04')
    const achieved = { ...unfinished, title: 'renamed', status: 'achieved' }
    const row = (goal?: unknown) => ritualEvent(goal ? { goal } : {})

    expect(closedGoal([row(), row(unfinished), row(achieved)])).toEqual(unfinished)
  })
})

describe('previous goal in the morning plan', () => {
  const morning = (plannedGoalId?: string | null) => ritualEvent({ ritual: 'morning', plannedGoalId })
  const evening = (status: 'achieved' | 'unfinished') => ritualEvent({ ritual: 'evening', goal: { taskId: 'evening', title: 'Updated goal', status } })

  it('offers the most recent confirmed morning plan after a skipped shutdown', () => {
    expect(previousGoal([morning('first'), morning('last')])).toEqual({ taskId: 'last', source: 'morning' })
    // No shutdown: the goal as the day left it (B promoted mid-day) beats the morning's plan (A).
    expect(previousGoal([morning('first')], 'promoted')).toEqual({ taskId: 'promoted', source: 'live' })
    expect(previousGoal([morning('first'), morning(null)])).toBeUndefined()
    expect(previousGoal([morning()])).toBeUndefined()
  })

  it('uses the shutdown outcome when it exists', () => {
    expect(previousGoal([morning('first'), evening('unfinished')])).toEqual({ taskId: 'evening', source: 'evening' })
    expect(previousGoal([morning('first'), evening('achieved')])).toBeUndefined()
    // A shutdown result still wins over the live rank.
    expect(previousGoal([morning('first'), evening('achieved')], 'promoted')).toBeUndefined()
  })
})
