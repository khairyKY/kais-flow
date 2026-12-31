import { describe, expect, it } from 'vitest'
import { expandEvents } from '../features/calendar/series'
import { dayBounds } from '../features/today/dayView'
import { dayWeight } from './dayWeight'
import { draftBlocks, plannedEvents, plannedTasks, planningDays } from './dayPlan'
import type { CalendarEvent, Task } from './types'

const day = '2026-12-31'
const zone = 'Africa/Cairo'
const task = (id: string, patch: Partial<Task> = {}) => ({ id, title: id, status: 'todo', duration_min: 60, ...patch } as Task)
const event = (patch: Partial<CalendarEvent> = {}) => ({
  id: 'meeting', title: 'Meeting', starts_at: `${day}T08:00:00Z`, ends_at: `${day}T09:00:00Z`,
  source: 'native', busy: true, all_day: false, ...patch,
} as CalendarEvent)

describe('planning days', () => {
  it('uses today through today plus six when the selection falls inside, across year boundaries', () => {
    expect(planningDays(day, '2027-01-06')).toEqual([
      day, '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06',
    ])
    expect(planningDays(day, day)[0]).toBe(day)
  })

  it('starts at a farther selection and advances when today rolls over', () => {
    expect(planningDays(day, '2027-01-07').at(-1)).toBe('2027-01-13')
    expect(planningDays('2027-01-01', '2027-01-07')[0]).toBe('2027-01-01')
  })
})

describe('one planned day', () => {
  it('counts a pick, due date and scheduled start once, with membership on the user’s clock', () => {
    const timed = task('timed', { due_at: `${day}T05:00:00Z`, scheduled_start: `${day}T07:00:00Z` })
    const overnight = task('overnight', { due_at: '2026-12-30T23:00:00Z' })
    const overdue = task('overdue', { due_at: '2026-12-30T15:00:00Z' })
    const rows = [timed, overnight, overdue, task('paused', { paused: true }), task('parked', { someday: true }), task('deleted', { deleted_at: day })]
    expect(plannedTasks(day, rows, ['timed', 'timed', 'paused', 'parked', 'deleted'], zone).map((t) => t.id)).toEqual(['timed', 'overnight'])
    expect(plannedTasks(day, rows, ['overdue'], zone)).toContain(overdue)
    expect(plannedTasks(day, rows, [], 'UTC')).toEqual([timed])
    expect(plannedEvents([event({ task_id: 'paused' }), event({ id: 'plain' })], rows).map((e) => e.id)).toEqual(['plain'])
  })

  it('counts an unsaved star and then its chosen time against the same hours without adding its estimate', () => {
    const rows = [task('draft', { duration_min: null })]
    const saved = [event()]
    expect(dayWeight(day, saved, plannedTasks(day, rows, [], zone), { zone })).toMatchObject({ booked: 60, guessed: 0 })
    const picks = plannedTasks(day, rows, ['draft'], zone)
    expect(dayWeight(day, saved, picks, { zone })).toMatchObject({ booked: 90, guessed: 1 })
    const times = [{ id: 'draft', start: 9 * 60 + 30, end: 11 * 60 + 30 }]
    const timed = draftBlocks(day, picks, times, saved, zone)
    expect(dayWeight(day, [...saved, ...timed], picks, { zone })).toMatchObject({ booked: 120, guessed: 0 })
    expect(draftBlocks(day, picks, times, [...saved, ...timed], zone)).toEqual([])
  })

  it('keeps recurring occurrences and applies exceptions across the seven days', () => {
    const days = planningDays(day, day)
    const source = event({ recurrence_rule: 'FREQ=DAILY;COUNT=7', recurrence_exdates: ['2027-01-02T08:00:00.000Z'] })
    const detached = event({ id: 'exception', series_id: source.id, starts_at: '2027-01-02T10:00:00Z', ends_at: '2027-01-02T12:00:00Z' })
    const expanded = expandEvents([source, detached], dayBounds(day, zone).start, dayBounds(days[6], zone).end, zone)
    expect(days.map((d) => dayWeight(d, expanded, [], { zone }).booked)).toEqual([60, 60, 120, 60, 60, 60, 60])
  })
})
