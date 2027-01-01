import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appZone, setAppZone } from '../../lib/appZone'
import type { CalendarEvent, Task } from '../../lib/types'
import { draftReplan } from './draftReplan'

const DAY = '2026-12-04'
const TOMORROW = '2026-12-05'
const at = (clock: string, day = DAY) => new Date(`${day}T${clock}:00+02:00`).toISOString()
const now = () => new Date(at('12:00'))
const task = (id = 'task', patch: Partial<Task> = {}): Task => ({
  id, title: id, project_id: null, domain_id: null, area_id: null, notes: null, status: 'todo', due_at: null,
  scheduled_start: null, scheduled_end: null, top3: false, snoozed_until: null, recurrence_rule: null, labels: [],
  priority: null, duration_min: null, someday: false, reminder_at: null, reminder_sent: false, completed_at: null,
  created_at: at('00:00'), updated_at: at('00:00'), ...patch,
})
const block = (taskId: string | null = 'task', from = '08:00', to = '08:30', patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: `${taskId}-${from}`, title: 'Calendar block', task_id: taskId, starts_at: at(from), ends_at: at(to),
  all_day: false, type: 'task', source: 'native', busy: true, gcal_id: null, gcal_etag: null, color: null,
  created_at: at('00:00'), updated_at: at('00:00'), ...patch,
})
const entry = (minutes: number, start = '10:00', taskId: string | null = 'task') => ({
  task_id: taskId, started_at: at(start), duration_min: minutes,
})

describe('draft replan', () => {
  let previousZone: string
  beforeEach(() => {
    previousZone = appZone()
    setAppZone('Africa/Cairo')
  })
  afterEach(() => setAppZone(previousZone))

  it.each<[string, Partial<CalendarEvent>]>([
    ['an all-day block', { all_day: true }],
    ['a deleted block', { deleted_at: at('09:00') }],
    ['a block without a task', { task_id: null }],
    ['a block that started before 04:00', { starts_at: at('03:59') }],
    ['a block still in progress', { ends_at: at('12:01') }],
    ['a future block', { starts_at: at('13:00'), ends_at: at('13:30') }],
    ['a Google block', { source: 'gcal' }],
    ['a subscribed block', { source: 'ics' }],
    ['a shared block', { shared_id: 'shared' }],
    ['a block shared with somebody', { shared_with: 'peer' }],
    ['a block mirrored by an integration', { external_ref: { id: 'linked', source: 'classroom' } }],
    ['a detached occurrence', { series_id: 'series' }],
    ['an exam-titled block', { title: 'Digital Design Final' }],
    ['an expanded occurrence', { seriesId: 'series' }],
    ['a block with a recurrence rule', { recurrence_rule: 'FREQ=DAILY' }],
    ['a reversed block', { ends_at: at('07:59') }],
  ])('excludes %s', (_label, patch) => {
    expect(draftReplan([block('task', '08:00', '08:30', patch)], [], [task()], now())).toEqual([])
  })

  it.each<[string, Partial<Task>]>([
    ['done', { status: 'done' }],
    ['cancelled', { status: 'cancelled' }],
    ['deleted', { deleted_at: at('09:00') }],
    ['someday', { someday: true }],
    ['paused', { paused: true }],
    ['repeating', { recurrence_rule: 'FREQ=DAILY' }],
    ['an exam', { title: 'Physics midterm' }],
    ...(['gcal', 'google', 'ics', 'classroom'].map((source): [string, Partial<Task>] => [source, { external_ref: { source, id: 'synced' } }])),
    ['a prayer', { title: '🕌 Fajr prayer' }],
    ['in a Time slot that has yet to end', { slot_id: 'slot', scheduled_start: at('11:00'), scheduled_end: at('13:00') }],
  ])('excludes a task that is %s', (_label, patch) => {
    expect(draftReplan([block()], [], [task('task', patch)], now())).toEqual([])
  })

  it('excludes a missing task', () => {
    expect(draftReplan([block()], [], [], now())).toEqual([])
  })

  it('protects the resolved goal and a shared project’s tasks', () => {
    const tasks = [task('goal'), task('group', { project_id: 'shared' }), task('personal')]
    expect(draftReplan(tasks.map(({ id }) => block(id)), [], tasks, now(), new Set(['goal']), new Set(['shared']))
      .map(({ task }) => task.id)).toEqual(['personal'])
  })

  it('leaves the task with no slot if the first free gap is past its due day', () => {
    const due = task('task', { due_at: at('23:00', TOMORROW) })
    const busy = block(null, '12:00', '20:00', { ends_at: at('20:00', TOMORROW) })
    expect(draftReplan([block(), busy], [], [due], now())[0].to).toBeNull()
    expect(draftReplan([block()], [], [due], now())[0].to?.starts_at).toBe(at('12:00'))
  })

  it('lets a same-day plan slip to tomorrow and refits a goal only on its own day', () => {
    const dated = task('task', { due_at: at('09:00') })
    const missed = block()
    const busy = block(null, '12:00', '20:00')
    expect(draftReplan([missed, busy], [], [dated], now())[0].to?.starts_at).toBe(at('08:00', TOMORROW))
    const goals = new Set([dated.id])
    expect(draftReplan([missed], [], [dated], now(), undefined, undefined, goals)[0].to?.starts_at).toBe(at('12:00'))
    expect(draftReplan([missed, busy], [], [dated], now(), undefined, undefined, goals)[0].to).toBeNull()
    expect(draftReplan([missed], [], [dated], now(), goals, undefined, goals)).toEqual([])
  })

  it('excludes a task with a positive round from the current loop day', () => {
    expect(draftReplan([block()], [entry(5, '04:00')], [task()], now())).toEqual([])
  })

  it.each([
    ['running', block('task', '11:30', '12:30')],
    ['upcoming from Google', block('task', '13:00', '14:00', { source: 'gcal' })],
    ['all-day tomorrow', block('task', '00:00', '00:00', { all_day: true, starts_at: at('00:00', TOMORROW), ends_at: at('00:00', '2026-12-06') })],
  ] as const)('excludes a task with another live block that is %s', (_label, planned) => {
    expect(draftReplan([block(), planned], [], [task()], now())).toEqual([])
  })

  it('includes the boundary block despite a deleted future block, an ended Time slot and irrelevant rounds', () => {
    const slipped = block('task', '04:00', '12:00')
    const deleted = block('task', '13:00', '14:00', { deleted_at: at('11:00') })
    const slotted = task('task', { slot_id: 'slot', scheduled_start: at('11:00'), scheduled_end: at('12:00') })
    const entries = [entry(25, '03:59'), entry(0), entry(-5), entry(20, '10:00', null), entry(20, '10:00', 'other')]

    expect(draftReplan([deleted, slipped], entries, [slotted], now()).map((row) => row.block)).toEqual([slipped])
  })

  it('drafts each block at its own length around busy events and earlier proposals', () => {
    const first = block('first', '08:00', '08:40', { busy: false })
    const second = block('second', '09:00', '09:20')
    const meeting = block(null, '12:15', '13:00')
    const tasks = [task('second'), task('first', { duration_min: 90 })]

    expect(draftReplan([second, meeting, first], [], tasks, now())).toEqual([
      { task: tasks[1], block: first, to: { starts_at: at('13:00'), ends_at: at('13:40') } },
      { task: tasks[0], block: second, to: { starts_at: at('13:45'), ends_at: at('14:05') } },
    ])
  })

  it('keeps seconds in the block length and avoids starting during a busy event ending mid-minute', () => {
    const slipped = block('task', '08:00', '08:30', { ends_at: '2026-12-04T06:30:30.000Z' })
    const meeting = block(null, '12:00', '12:15', { ends_at: '2026-12-04T10:15:30.000Z' })

    expect(draftReplan([slipped, meeting], [], [task()], now())[0].to).toEqual({
      starts_at: at('12:30'), ends_at: '2026-12-04T11:00:30.000Z',
    })
  })

  it('uses tomorrow’s first slot when today is full', () => {
    const busy = block(null, '08:00', '20:00')

    expect(draftReplan([busy, block()], [], [task()], now())[0].to).toEqual({
      starts_at: at('08:00', TOMORROW), ends_at: at('08:30', TOMORROW),
    })
  })

  it('returns a row with no placement when no slot fits', () => {
    const busy = block(null, '08:00', '20:00', { ends_at: at('20:00', '2026-12-19') })
    const slipped = block()
    const open = task()

    expect(draftReplan([busy, slipped], [], [open], now())).toEqual([{ task: open, block: slipped, to: null }])
  })

  it('includes last evening’s block at 01:30 and drops it at 04:00', () => {
    const slipped = block('task', '21:00', '22:00')

    expect(draftReplan([slipped], [], [task()], new Date(at('01:30', TOMORROW))).map((row) => row.block)).toEqual([slipped])
    expect(draftReplan([slipped], [], [task()], new Date(at('04:00', TOMORROW)))).toEqual([])
  })

  it('keeps each task’s latest slipped block, then orders rows by start and id', () => {
    const older = block('task', '07:00', '07:30')
    const latest = block('task', '09:00', '09:30', { id: 'a' })
    const sameStart = block('other', '09:00', '09:30', { id: 'b' })
    const earlierStart = block('earlier', '08:00', '08:30', { id: 'z' })

    expect(draftReplan([sameStart, latest, older, earlierStart], [], [task(), task('other'), task('earlier')], now())
      .map((row) => row.block)).toEqual([earlierStart, latest, sameStart])
  })

  it('leaves the inputs unchanged', () => {
    const events = Object.freeze([Object.freeze(block()), Object.freeze(block(null, '12:00', '13:00'))])
    const entries = Object.freeze([Object.freeze(entry(0))])
    const tasks = Object.freeze([Object.freeze(task())])
    const time = now()
    const original = structuredClone({ events, entries, tasks, time })

    expect(draftReplan(events, entries, tasks, time)).toHaveLength(1)
    expect({ events, entries, tasks, time }).toEqual(original)
  })
})
