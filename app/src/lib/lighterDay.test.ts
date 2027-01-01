import { describe, expect, it } from 'vitest'
import { plannedTasks } from './dayPlan'
import { lighterDay } from './lighterDay'
import type { CalendarEvent, Task } from './types'

const day = '2027-01-02'
const next = '2027-01-03'
const monday = '2027-01-04'
const zone = 'UTC'
const at = (date: string, clock: string) => `${date}T${clock}:00.000Z`
const task = (id: string, minutes: number, patch: Partial<Task> = {}) => ({
  id, user_id: 'me', title: id, status: 'todo', duration_min: minutes, ...patch,
} as Task)
const event = (id: string, date: string, start: string, end: string, patch: Partial<CalendarEvent> = {}) => ({
  id, title: id, starts_at: at(date, start), ends_at: at(date, end), type: 'event', busy: true, all_day: false, source: 'native', ...patch,
} as CalendarEvent)
const booked = (start = '08:00', end = '16:00') => event('Work', day, start, end)
const exam = (date: string) => event('Crypto exam', date, '13:00', '14:00', { all_day: true })

function offer(tasks: Task[], events: CalendarEvent[], protectedIds: string[] = [], rows = events, sharedProjects: string[] = []) {
  return lighterDay({
    day, zone, userId: 'me', tasks, events, rows, protectedIds: new Set(protectedIds), sharedProjects: new Set(sharedProjects),
    tasksOn: (date) => plannedTasks(date, tasks, date === day ? tasks.map((t) => t.id) : [], zone),
  })
}

describe('lighter day', () => {
  it('keeps shared project work and a task with its own booking on a different day fixed', () => {
    const group = task('group work', 60, { project_id: 'shared' })
    const later = task('later', 60)
    const away = event('away', next, '09:00', '10:00', { task_id: later.id, type: 'task' })
    expect(offer([group, later], [booked('08:00', '19:00'), away], [], undefined, ['shared'])).toEqual({ kind: 'fixed' })
  })

  it('does not show a fixed card if the whole day’s task work is done', () => {
    expect(offer([task('finished', 60, { status: 'done' })], [booked('08:00', '19:00')])).toBeNull()
  })

  it('uses the estimate the moved block will write, even when the block is Free', () => {
    const moving = task('move', 30)
    const free = event('free task block', day, '07:00', '19:00', { task_id: moving.id, type: 'task', busy: false })
    expect(offer([moving], [booked('08:00', '18:00'), free])).toEqual({ kind: 'no-day' })
  })
  it('picks the smallest task that relieves overload, then the lightest destination and earliest tie', () => {
    const tasks = [task('short', 30), task('enough', 90), task('long', 150)]
    expect(offer(tasks, [booked('08:00', '15:00'), event('Busy', next, '12:00', '13:00')])).toMatchObject({
      kind: 'move', task: { id: 'enough' }, day: monday, weight: { booked: 90 }, time: null,
    })
  })

  it('uses the largest helpful task when no single move relieves overload', () => {
    expect(offer([task('short', 30), task('long', 90)], [booked('08:00', '19:00')]))
      .toMatchObject({ kind: 'move', task: { id: 'long' }, day: next })
  })

  it('obeys a deadline, skips the exam itself and weighs an exam the next day', () => {
    const moving = task('move', 90, { due_at: at(monday, '18:00') })
    expect(offer([moving], [booked('07:00', '18:00'), exam(next)])).toMatchObject({ kind: 'move', day: monday })
    expect(offer([moving], [booked('07:00', '17:00'), event('Work next', next, '08:00', '14:00'), exam(monday)]))
      .toEqual({ kind: 'no-day' })
  })

  it('leaves finished, repeating, external, shared, goal, running, exam and overdue tasks fixed', () => {
    const tasks = [
      task('done', 60, { status: 'done' }), task('completed', 60, { completed_at: at(day, '08:00') }),
      task('repeat', 60, { recurrence_rule: 'FREQ=DAILY' }), task('foreign', 60, { user_id: 'theirs' }),
      task('unknown owner', 60, { user_id: undefined }), task('Crypto exam', 60),
      task('goal', 60), task('running', 60),
      task('overdue', 60, { due_at: at('2027-01-01', '09:00') }),
      ...['gcal', 'ics', 'classroom'].map((source) => task(source, 60, { external_ref: { id: source, source } })),
      task('shared block', 60), task('series block', 60), task('plain event', 60), task('synced block', 60),
    ]
    const protectedRows = [
      event('shared', day, '08:00', '09:00', { type: 'task', task_id: 'shared block', shared_id: 'linked' }),
      event('detached', monday, '08:00', '09:00', { type: 'task', task_id: 'series block', series_id: 'series' }),
      event('plain', day, '08:00', '09:00', { task_id: 'plain event' }),
      event('synced', day, '08:00', '09:00', { type: 'task', task_id: 'synced block', source: 'gcal' }),
    ]
    expect(offer(tasks, [booked()], ['goal', 'running'], protectedRows)).toEqual({ kind: 'fixed' })
    expect(offer([], [booked('07:00', '18:00')])).toEqual({ kind: 'fixed' })
    expect(offer([], [])).toBeNull()
  })

  it('never offers to move a booking that adds no load to the source day', () => {
    const block = event('parallel', day, '09:00', '10:00', { task_id: 'parallel', type: 'task' })
    expect(offer([task('parallel', 60)], [booked('07:00', '18:00'), block])).toEqual({ kind: 'no-day' })
  })

  it('keeps the clock time, then falls back to the first gap, then to a date', () => {
    const block = event('move', day, '17:00', '18:00', { task_id: 'move', type: 'task' })
    const moving = task('move', 60, { due_at: at(next, '23:00') })
    const source = [booked('06:00', '16:00'), block]
    expect(offer([moving], source)).toMatchObject({ time: { starts_at: at(next, '17:00'), ends_at: at(next, '18:00') } })
    expect(offer([moving], [...source, event('Busy', next, '17:00', '18:00')])).toMatchObject({
      time: { starts_at: at(next, '09:00'), ends_at: at(next, '10:00') },
    })
    const bookedAway = [
      event('Sleep', next, '00:00', '18:00'),
      { ...event('Sleep', next, '18:00', '23:59'), ends_at: at(monday, '00:00') },
    ]
    expect(offer([moving], [...source, ...bookedAway])).toMatchObject({ time: null, wasTimed: true, day: next })
  })

  it('offers a task dated that day only after an undated one, and says its date moves', () => {
    const dated = task('dated', 90, { due_at: at(day, '09:00') })
    expect(offer([dated], [booked('08:00', '18:00')])).toMatchObject({ kind: 'move', task: { id: 'dated' }, day: next, redates: true })
    expect(offer([dated, task('undated', 120)], [booked('08:00', '16:00')])).toMatchObject({ task: { id: 'undated' }, redates: false })
  })

  it('never brings a later deadline forward when it has no time to give', () => {
    const moving = task('move', 90, { due_at: at(monday, '18:00') })
    expect(offer([moving], [booked('07:00', '18:00')])).toMatchObject({ kind: 'move', day: monday, time: null })
  })
})
