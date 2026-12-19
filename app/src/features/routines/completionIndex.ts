import type { RoutineCompletion } from '../../lib/types'

export const EMPTY_DATES: string[] = []

/** Group once per completion snapshot; retain input order and duplicate dates as before. */
export function indexCompletionDates(completions: readonly RoutineCompletion[]): Map<string, string[]> {
  const index = new Map<string, string[]>()
  for (const completion of completions) {
    const dates = index.get(completion.routine_id)
    if (dates) dates.push(completion.completed_on)
    else index.set(completion.routine_id, [completion.completed_on])
  }
  return index
}
