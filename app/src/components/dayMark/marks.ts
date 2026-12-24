// What a day's marks stand for: the things finished on it, in the order they were finished, and the true
// words said about them at night. Pure (tested in marks.test.ts).
import type { MarkKind } from './draw'
import type { Routine, RoutineCompletion, Task } from '../../lib/types'

export interface DayMark {
  id: string
  kind: MarkKind
  title: string
  at: number
}

/** Every finished thing once. A subtask ticked along with its parent is the parent's leaf, not its own. */
export function dayMarks(
  tasks: readonly Task[],
  completions: readonly RoutineCompletion[],
  routines: readonly Routine[],
  day: { key: string; has: (at: Date) => boolean; goalId?: string; topIds?: ReadonlySet<string> },
): DayMark[] {
  const done = tasks.filter((t) => t.completed_at && !t.deleted_at && day.has(new Date(t.completed_at)))
  const ids = new Set(done.map((t) => t.id))
  const names = new Map(routines.map((r) => [r.id, r.name]))
  const marks: DayMark[] = done
    .filter((t) => !t.parent_task_id || !ids.has(t.parent_task_id))
    .map((t) => ({ id: t.id, kind: t.id === day.goalId ? 'goal' : day.topIds?.has(t.id) ? 'top' : 'leaf', title: t.title, at: Date.parse(t.completed_at!) }))
  const ticked = new Set<string>()
  for (const c of completions) {
    const name = names.get(c.routine_id)
    if (c.completed_on !== day.key || !name || ticked.has(c.routine_id)) continue
    ticked.add(c.routine_id)
    marks.push({ id: c.routine_id, kind: 'leaf', title: name, at: Date.parse(c.created_at) })
  }
  return marks.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const word = (n: number) => WORDS[n] ?? String(n)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** The night's two lines. Facts only: no praise, no guilt. `weekday` is the day's name. */
export function dayWords(marks: readonly DayMark[], weekday: string): { head: string; line: string } {
  const goal = marks.find((m) => m.kind === 'goal')
  const rest = marks.filter((m) => m !== goal)
  const n = rest.length
  if (goal) return { head: goal.title, line: n ? `Done today, with ${word(n)} other thing${n > 1 ? 's' : ''}.` : 'Done today.' }
  if (n === 0) return { head: `A quiet ${weekday}.`, line: 'It counts too.' }
  if (n === 1) return { head: rest[0].title, line: 'Done today. The rest can wait.' }
  return { head: `${cap(word(n))} things done today.`, line: n === 2 ? `${rest[0].title} and ${rest[1].title}.` : `${rest[0].title}, ${rest[1].title} and ${word(n - 2)} more.` }
}
