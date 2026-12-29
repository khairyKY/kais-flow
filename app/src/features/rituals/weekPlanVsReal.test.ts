import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appZone, setAppZone } from '../../lib/appZone'
import { loopDayKey } from './loopDay'
import { weekPlanVsReal } from './weekPlanVsReal'

const start = '2026-12-20'
const at = (day: number, hour: string) => `2026-12-${day}T${hour}:00+02:00`
const task = (id: string, area_id: string | null = null, project_id: string | null = null) =>
  ({ id, title: id, status: 'todo' as const, area_id, project_id })
const block = (task_id: string, day: number, from = '08:00', to = '09:00') =>
  ({ task_id, starts_at: at(day, from), ends_at: at(day, to), all_day: false })
const entry = (task_id: string | null, day: number, duration_min: number, hour = '09:00') =>
  ({ task_id, started_at: at(day, hour), ended_at: null, duration_min })

describe('week plan vs real', () => {
  let previousZone: string
  beforeEach(() => {
    previousZone = appZone()
    setAppZone('Africa/Cairo')
  })
  afterEach(() => setAppZone(previousZone))

  it('includes the 01:30 round on the last loop day and excludes the following week', () => {
    const today = loopDayKey(new Date(at(27, '01:30')))
    const events = [block('work', 19), block('work', 20), block('work', 26), block('work', 27)]
    const entries = [entry('work', 27, 20, '01:00'), entry('work', 27, 70, '04:00')]
    const tasks = [task('work', 'a')]
    const areas = [{ id: 'a', name: 'Work' }]
    expect(weekPlanVsReal(start, today, events, entries, tasks, areas, [])).toMatchObject({
      plannedMin: 120, realMin: 20,
    })
    expect(weekPlanVsReal(start, '2026-12-28', events, entries, tasks, areas, [])).toMatchObject({
      plannedMin: 120, realMin: 20,
    })
    expect(weekPlanVsReal(start, '2026-12-24', events, entries, tasks, areas, [])).toMatchObject({
      plannedMin: 60, realMin: 0,
    })
  })

  it('groups by Area, then Project, keeping identical names and ids across kinds separate', () => {
    const tasks = [task('a', 'work', 'work'), task('b', 'unknown', 'work'), task('c')]
    const areas = [{ id: 'work', name: 'Study' }]
    const projects = [{ id: 'work', name: 'Study' }]
    const events = [block('a', 20), block('a', 21), block('b', 20), block('c', 21)]
    const entries = [entry('a', 21, 135), entry('b', 20, 80), entry('c', 21, 200), entry(null, 22, 25)]
    expect(weekPlanVsReal(start, '2026-12-23', events, entries, tasks, areas, projects)).toEqual({
      plannedMin: 240, realMin: 440,
      runsLong: { id: 'project:work', name: 'Study', plannedMin: 60, realMin: 80 },
      kinds: [
        { id: 'area:work', name: 'Study', plannedMin: 120, realMin: 135 },
        { id: 'other', name: 'Everything else', plannedMin: 60, realMin: 225 },
      ],
    })
  })

  it('requires 15 extra minutes and a plan, and limits the other kinds to the top five plans', () => {
    const areas = Array.from({ length: 7 }, (_, n) => ({ id: String(n), name: `Area ${n}` }))
    const tasks = areas.map(({ id }) => task(id, id))
    const events = areas.slice(1).map(({ id }, i) => block(id, 20, '08:00', `08:${10 + i * 5}`))
    const almost = [entry('0', 20, 120), entry('1', 20, 24)]
    const without = weekPlanVsReal(start, start, events, almost, tasks, areas, [])
    expect(without.runsLong).toBeNull()
    expect(without.kinds.map(({ plannedMin }) => plannedMin)).toEqual([35, 30, 25, 20, 15])
    expect(weekPlanVsReal(start, start, events, [...almost, entry('1', 21, 1, '01:00')], tasks, areas, []).runsLong)
      .toMatchObject({ id: 'area:1', plannedMin: 10, realMin: 25 })
  })

  it('returns an empty week when there has been no activity', () => {
    expect(weekPlanVsReal(start, start, [], [], [], [], [])).toEqual({
      plannedMin: 0, realMin: 0, runsLong: null, kinds: [],
    })
  })
})
