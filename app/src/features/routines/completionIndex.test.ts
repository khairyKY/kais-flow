import { describe, expect, it } from 'vitest'
import { indexCompletionDates } from './completionIndex'
import { routineStreak } from './streaks'
import type { RoutineCompletion } from '../../lib/types'

function completion(routine_id: string, completed_on: string): RoutineCompletion {
  return { id: crypto.randomUUID(), routine_id, completed_on, created_at: '' }
}

describe('indexCompletionDates', () => {
  it('groups interleaved history without sorting, mutating or deduplicating it', () => {
    const rows = [completion('a', '2026-07-08'), completion('b', '2026-07-06'), completion('a', '2026-07-07'), completion('a', '2026-07-08')]
    const before = structuredClone(rows)
    const index = indexCompletionDates(rows)
    expect([...index]).toEqual([['a', ['2026-07-08', '2026-07-07', '2026-07-08']], ['b', ['2026-07-06']]])
    expect(rows).toEqual(before)
    expect(index.get('missing')).toBeUndefined()
    expect(indexCompletionDates([]).size).toBe(0)
  })

  it('preserves cadence and grace streak results for each routine', () => {
    const rows = [completion('a', '2026-07-08'), completion('b', '2026-07-07'), completion('a', '2026-07-06'), completion('a', '2026-07-05')]
    const index = indexCompletionDates(rows)
    for (const id of ['a', 'b', 'new']) {
      for (const cadence of [{ weekdays: [0, 1, 2, 3, 4, 5, 6] }, { weekdays: [1, 3, 5] }, { weekdays: [] }]) {
        expect(routineStreak(index.get(id) ?? [], cadence, new Date('2026-07-08T12:00:00')))
          .toEqual(routineStreak(rows.filter((r) => r.routine_id === id).map((r) => r.completed_on), cadence, new Date('2026-07-08T12:00:00')))
      }
    }
  })
})
