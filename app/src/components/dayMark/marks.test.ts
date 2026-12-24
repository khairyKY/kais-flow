import { describe, expect, it } from 'vitest'
import type { Routine, RoutineCompletion, Task } from '../../lib/types'
import { canWrite, vine, vineSvg, VINE_W, writeSvg } from './draw'
import { dayMarks, dayWords } from './marks'

const at = (h: number) => `2026-12-24T${String(h).padStart(2, '0')}:00:00Z`
const task = (id: string, h: number | null, more: Partial<Task> = {}) => ({ id, title: id, completed_at: h == null ? null : at(h), deleted_at: null, parent_task_id: null, ...more }) as Task
const day = { key: '2026-12-24', has: (d: Date) => d.toISOString().startsWith('2026-12-24') }

describe('dayMarks', () => {
  it('lists what was finished that day in the order it was finished, with its kind', () => {
    const tasks = [task('late', 15), task('goal', 11), task('open', null), task('top', 9), task('gone', 10, { deleted_at: at(12) })]
    const routines = [{ id: 'r', name: 'Walk' }] as Routine[]
    const done = [{ routine_id: 'r', completed_on: '2026-12-24', created_at: at(8) }, { routine_id: 'r', completed_on: '2026-12-23', created_at: at(7) }] as RoutineCompletion[]
    expect(dayMarks(tasks, done, routines, { ...day, goalId: 'goal', topIds: new Set(['goal', 'top']) }).map((m) => [m.id, m.kind])).toEqual([['r', 'leaf'], ['top', 'top'], ['goal', 'goal'], ['late', 'leaf']])
  })
  it('a subtask ticked with its parent is one leaf; on its own it is its own', () => {
    expect(dayMarks([task('p', 9), task('s', 9, { parent_task_id: 'p' }), task('x', 10, { parent_task_id: 'other' })], [], [], day).map((m) => m.id)).toEqual(['p', 'x'])
  })
})

describe('dayWords', () => {
  const m = (title: string, kind: 'leaf' | 'goal' = 'leaf') => ({ id: title, kind, title, at: 0 })
  it('says only what happened', () => {
    expect(dayWords([], 'Tuesday')).toEqual({ head: 'A quiet Tuesday.', line: 'It counts too.' })
    expect(dayWords([m('Laundry')], 'Tuesday')).toEqual({ head: 'Laundry', line: 'Done today. The rest can wait.' })
    expect(dayWords([m('A'), m('B'), m('C'), m('D')], 'Tuesday')).toEqual({ head: 'Four things done today.', line: 'A, B and two more.' })
    expect(dayWords([m('A'), m('Exam', 'goal')], 'Tuesday')).toEqual({ head: 'Exam', line: 'Done today, with one other thing.' })
  })
})

describe('the vine', () => {
  it('draws the same day the same way, and another day differently', () => {
    expect(vineSvg('2026-12-24', ['leaf', 'goal'])).toBe(vineSvg('2026-12-24', ['leaf', 'goal']))
    expect(vine('2026-12-24').d).not.toBe(vine('2026-12-25').d)
  })
  it('keeps every thing of a very full day on the strip', () => {
    const v = vine('2026-12-24')
    for (const n of [1, 7, 8, 20, 60]) for (let i = 0; i < n; i++) expect(v.at(i, n).x).toBeLessThan(VINE_W)
    expect(v.reach(60)).toBeLessThanOrEqual(1)
  })
})

describe('handwriting', () => {
  it('wraps at the width, and leaves Arabic and emoji to the page’s own type', () => {
    const w = writeSvg(['one two three four'], (s, size) => s.length * size * 0.5, { size: 20, max: 80 })
    expect(new Set(w.words.map((x) => x.line)).size).toBeGreaterThan(1)
    expect(w.words).toHaveLength(4)
    expect([canWrite('Good morning, Kai'), canWrite('مذاكرة'), canWrite('Gym 💪')]).toEqual([true, false, false])
  })
  it('never lets a title into the markup', () => {
    expect(writeSvg(['<img onerror=x>'], (s) => s.length, {}).html).not.toContain('<img')
  })
})
