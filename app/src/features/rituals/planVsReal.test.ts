import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appZone, setAppZone } from '../../lib/appZone'
import type { CalendarEvent, Task, TimeEntry } from '../../lib/types'
import { expandEvents } from '../calendar/series'
import { planVsReal } from './planVsReal'

const DAY = '2026-12-04'
const CAIRO = 'Africa/Cairo'
const at = (clock: string) => `${DAY}T${clock}:00Z`
const empty = { rows: [], plannedMin: 0, realMin: 0, unplannedMin: 0 }

const task = (id: string, patch: Partial<Task> = {}) => ({ id, title: id, status: 'todo' as const, ...patch })
const block = (taskId: string | null, startsAt: string, endsAt: string, patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: `${taskId}-${startsAt}`, title: 'Calendar title', task_id: taskId, starts_at: startsAt, ends_at: endsAt,
  all_day: false, type: 'task', source: 'native', busy: true, gcal_id: null, gcal_etag: null, color: null,
  created_at: at('00:00'), updated_at: at('00:00'), ...patch,
})
const entry = (taskId: string | null, start: string, minutes: number, patch: Partial<TimeEntry> = {}) => ({
  task_id: taskId, started_at: start, duration_min: minutes, ended_at: null, ...patch,
})

describe('plan vs real', () => {
  let previousZone: string
  beforeEach(() => {
    previousZone = appZone()
    setAppZone(CAIRO)
  })
  afterEach(() => setAppZone(previousZone))

  it('omits Free, paused, someday and cancelled bookings while retaining the focus that happened', () => {
    const tasks = [task('free'), task('paused', { paused: true }), task('someday', { someday: true }), task('cancelled', { status: 'cancelled' })]
    const events = tasks.map(({ id }) => block(id, at('09:00'), at('10:00'), { busy: id !== 'free' }))
    const entries = tasks.map(({ id }) => entry(id, at('09:00'), 15))
    expect(planVsReal(DAY, events, entries, tasks)).toMatchObject({ plannedMin: 0, realMin: 60, unplannedMin: 60 })
  })

  it('uses the task title and completion status, and counts only logged minutes as work', () => {
    const tasks = [
      task('booked', { title: 'Only booked', duration_min: 80 }),
      task('worked'), task('done', { status: 'done' }), task('done-with-log', { status: 'done' }),
      task('unrelated', { status: 'done' }),
    ]
    const events = [
      block('booked', at('06:00'), at('06:30')), block('worked', at('07:00'), at('07:30')),
      block('done', at('08:00'), at('08:30')), block('done-with-log', at('09:00'), at('09:30')),
    ]
    const entries = [entry('worked', at('06:30'), 12), entry('worked', at('07:00'), 25), entry('done-with-log', at('09:00'), 10)]

    expect(planVsReal(DAY, events, entries, tasks)).toEqual({
      rows: [
        { taskId: 'booked', title: 'Only booked', plannedMin: 30, realMin: 0, state: 'unconfirmed' },
        { taskId: 'worked', title: 'worked', plannedMin: 30, realMin: 37, state: 'worked' },
        { taskId: 'done', title: 'done', plannedMin: 30, realMin: 0, state: 'done' },
        { taskId: 'done-with-log', title: 'done-with-log', plannedMin: 30, realMin: 10, state: 'done' },
      ],
      plannedMin: 120, realMin: 47, unplannedMin: 0,
    })
  })

  it('counts each task’s overlapping blocks once and keeps different tasks separate', () => {
    const whole = block('first', at('06:00'), at('07:00'))
    const events = [
      block('first', at('08:00'), at('08:30')), block('first', at('06:45'), at('07:30')),
      block('other', at('06:30'), at('07:15')), block('first', at('06:15'), at('06:20')),
      whole, { ...whole, id: 'duplicate' },
    ]

    const result = planVsReal(DAY, events, [], [task('other'), task('first')])
    expect(result.rows.map((row) => [row.taskId, row.plannedMin])).toEqual([['first', 120], ['other', 45]])
    expect(result.plannedMin).toBe(165)
  })

  it('puts planned rows first, orders unplanned rows by their first round, and counts taskless time', () => {
    const events = [block('planned', at('13:00'), at('13:30'))]
    const entries = [
      entry('early', at('11:00'), 15), entry('late', at('09:00'), 22), entry('early', at('08:00'), 10),
      entry(null, at('10:00'), 5, { project_id: 'project' }), entry('planned', at('07:00'), 12),
    ]

    expect(planVsReal(DAY, events, entries, [task('late'), task('early'), task('planned')])).toEqual({
      rows: [
        { taskId: 'planned', title: 'planned', plannedMin: 30, realMin: 12, state: 'worked' },
        { taskId: 'early', title: 'early', plannedMin: 0, realMin: 25, state: 'worked' },
        { taskId: 'late', title: 'late', plannedMin: 0, realMin: 22, state: 'worked' },
      ],
      plannedMin: 30, realMin: 64, unplannedMin: 52,
    })
  })

  it('ignores deleted tasks and events, all-day blocks, missing tasks, and prayers', () => {
    const tasks = [
      task('trash', { deleted_at: at('06:00') }), task('fajr', { title: '🕌 Fajr prayer' }),
      task('isha', { title: 'صلاة العشاء' }), task('all-day'), task('removed-block'),
      task('study', { title: 'Read about prayer' }),
    ]
    const events = [
      block('trash', at('08:00'), at('08:30')), block('unknown', at('08:00'), at('08:30')),
      block('fajr', at('08:00'), at('08:30')), block('isha', at('08:00'), at('08:30')),
      block('all-day', at('00:00'), at('21:00'), { all_day: true }),
      block('removed-block', at('08:00'), at('08:30'), { deleted_at: at('07:00') }),
      block(null, at('08:00'), at('08:30')), block('study', at('09:00'), at('09:30')),
    ]
    const entries = ['trash', 'unknown', 'fajr', 'isha', 'study'].map((id) => entry(id, at('09:00'), 15))

    expect(planVsReal(DAY, events, entries, tasks)).toEqual({
      rows: [{ taskId: 'study', title: 'Read about prayer', plannedMin: 30, realMin: 15, state: 'worked' }],
      plannedMin: 30, realMin: 15, unplannedMin: 0,
    })
  })

  it('gives invalid dates, reversed blocks and rounds, and non-positive or non-finite minutes zero weight', () => {
    const events = [
      block('task', at('09:00'), at('09:30')), block('task', at('08:30'), at('08:00')),
      block('task', 'bad', at('08:00')), block('task', at('08:00'), 'bad'),
      block('invalid-only', at('08:00'), at('08:00')),
    ]
    const entries = [
      entry('task', 'bad', 20), entry('task', at('06:00'), 20, { ended_at: at('05:00') }),
      entry('task', at('06:00'), 20, { ended_at: 'bad' }),
      ...[0, -10, NaN, Infinity].map((duration) => entry('task', at('06:00'), duration)),
    ]

    expect(planVsReal(DAY, events, entries, [task('task'), task('invalid-only')])).toEqual({
      rows: [{ taskId: 'task', title: 'task', plannedMin: 30, realMin: 0, state: 'unconfirmed' }],
      plannedMin: 30, realMin: 0, unplannedMin: 0,
    })
    expect(planVsReal('2026-02-31', events, entries, [task('task')])).toEqual(empty)
  })

  it('splits blocks at 04:00 and counts each full round on its starting loop day', () => {
    const afterRollover = '2026-12-05T02:40:00Z'
    const rollover = '2026-12-05T02:00:00Z'
    const events = [
      block('late', '2026-12-05T01:40:00Z', afterRollover), block('early', '2026-12-05T01:30:00Z', afterRollover),
      block('before', '2026-12-05T01:00:00Z', rollover), block('after', rollover, '2026-12-05T02:15:00Z'),
      block('night', at('23:30'), at('23:45')), // 01:30 on December 5 in Cairo
    ]
    const tasks = [task('late'), task('early'), task('before'), task('after'), task('night')]
    const entries = [
      entry('night', at('23:30'), 15),
      entry('early', '2026-12-05T01:50:00Z', 30, { ended_at: '2026-12-05T02:20:00Z' }),
      entry('after', rollover, 5),
    ]

    const before = planVsReal(DAY, events, entries, tasks)
    expect(before.rows.map((row) => [row.taskId, row.plannedMin, row.realMin])).toEqual([
      ['night', 15, 15], ['before', 60, 0], ['early', 30, 30], ['late', 20, 0],
    ])
    expect(before).toMatchObject({ plannedMin: 125, realMin: 45, unplannedMin: 0 })

    const after = planVsReal('2026-12-05', events, entries, tasks)
    expect(after.rows.map((row) => [row.taskId, row.plannedMin, row.realMin])).toEqual([
      ['early', 40, 0], ['late', 40, 0], ['after', 15, 5],
    ])
    expect(after).toMatchObject({ plannedMin: 95, realMin: 5, unplannedMin: 0 })
  })

  it.each([
    [CAIRO, '2026-04-23', '2026-04-23T02:00:00Z', '2026-04-24T01:00:00Z', 23],
    [CAIRO, '2026-04-24', '2026-04-24T01:00:00Z', '2026-04-25T01:00:00Z', 24],
    [CAIRO, '2026-10-29', '2026-10-29T01:00:00Z', '2026-10-30T02:00:00Z', 25],
    [CAIRO, '2026-10-30', '2026-10-30T02:00:00Z', '2026-10-31T02:00:00Z', 24],
    ['America/Santiago', '2024-09-07', '2024-09-07T08:00:00Z', '2024-09-08T07:00:00Z', 23],
    ['America/Santiago', '2024-09-08', '2024-09-08T07:00:00Z', '2024-09-09T07:00:00Z', 24],
  ] as const)('clips the %s loop day %s using its actual DST boundaries', (zone, day, start, end, hours) => {
    setAppZone(zone)
    const justBefore = new Date(Date.parse(start) - 60_000).toISOString()
    const justAfter = new Date(Date.parse(end) + 60_000).toISOString()
    const events = [block('task', justBefore, justAfter)]
    const entries = [entry('task', justBefore, 10), entry('task', start, 5), entry('task', end, 10)]

    expect(planVsReal(day, events, entries, [task('task')])).toMatchObject({
      plannedMin: hours * 60, realMin: 5, unplannedMin: 0,
    })
  })

  it('shares a Time slot evenly between its tasks, so the slot counts once and its work is planned', () => {
    const slot = { slot_id: 'slot', slot_date: DAY, scheduled_start: at('08:00'), scheduled_end: at('10:00') }
    const tasks = [task('a', slot), task('b', slot), task('left', { ...slot, slot_date: null })]

    expect(planVsReal(DAY, [], [entry('a', at('08:00'), 25)], tasks)).toEqual({
      rows: [
        { taskId: 'a', title: 'a', plannedMin: 60, realMin: 25, state: 'worked' },
        { taskId: 'b', title: 'b', plannedMin: 60, realMin: 0, state: 'unconfirmed' },
      ],
      plannedMin: 120, realMin: 25, unplannedMin: 0,
    })
    expect(planVsReal('2026-12-05', [], [], tasks)).toEqual(empty)
  })

  it('uses the occurrence expanded by the calendar', () => {
    const series = block('task', '2026-12-03T08:00:00Z', '2026-12-03T08:30:00Z', { recurrence_rule: 'FREQ=DAILY' })
    const events = expandEvents([series], new Date(at('00:00')), new Date(at('20:00')), CAIRO)

    expect(planVsReal(DAY, events, [], [task('task')])).toMatchObject({ plannedMin: 30 })
  })

  it('excludes the prayer occurrence of a Time slot from planned time', () => {
    const prayer = block(null, at('14:00'), at('16:00'), { id: 'slot', type: 'time_block', title: 'Dhuhr' })
    const held = task('held', { slot_id: 'slot', slot_date: DAY, scheduled_start: at('14:15'), scheduled_end: at('16:00') })
    expect(planVsReal(DAY, [prayer], [], [held])).toEqual(empty)
  })
})
