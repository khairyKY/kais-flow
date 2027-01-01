import { describe, expect, it, vi } from 'vitest'

vi.mock('../projects/api', () => ({ logTimeEntry: vi.fn() }))
vi.mock('../../lib/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn() } }))
vi.mock('../../lib/sounds', () => ({ playSound: vi.fn() }))

import { fromIsland, islandPush, type IslandState } from './island'
import { DEFAULT_SETTINGS } from './focusStore'

const NOW = Date.parse('2026-12-31T10:00:00.000Z')
const START = NOW - 10 * 60_000
const block = { title: 'Deep work', start: new Date(NOW).toISOString(), end: new Date(NOW + 5_400_000).toISOString(), srcStart: 'a', srcEnd: 'b', color: 'var(--blk-iris)', ink: 'var(--blk-iris-ink)', rounds: 3, fill: true, fromCalendar: true, eventId: 'e1' }
const task = (id: string, over = {}) => ({ id, title: id, status: 'todo' as const, project_id: 'p1', scheduled_start: null, scheduled_end: null, duration_min: null, slot_id: null, deleted_at: null, ...over })

type Timer = Parameters<typeof islandPush>[0]
const push = (over: Partial<Timer>, title = 'Essay') =>
  islandPush(
    { mode: 'pomodoro', isRunning: false, secondsLeft: 1500, pomodoroStartIso: null, stretchMin: null, restOver: false, kept: 0, block, currentRound: 1, settings: DEFAULT_SETTINGS, activeTask: { id: 't1', project_id: null }, ...over },
    NOW,
    { rev: 4, title, queue: [{ id: 't1', title: 'Essay', of: 1 }, { id: 't2', title: 'x'.repeat(200), of: 2 }], day: '2026-12-31', names: true, island: true, notifyOver: true, notifyRest: true, quiet: false },
  )

describe('page → island', () => {
  it('a running, a held and an idle round', () => {
    expect(push({ isRunning: true, secondsLeft: 900, pomodoroStartIso: new Date(START).toISOString(), kept: 1, currentRound: 2 }))
      .toMatchObject({ phase: 'focus', n: 2, of: 3, cycle: 2, startedAt: START, endsAt: NOW + 900_000, left: 0, stretchMin: 25, rev: 4 })
    expect(push({ secondsLeft: 900, pomodoroStartIso: new Date(START).toISOString() })).toMatchObject({ phase: 'paused', n: 1, endsAt: 0, left: 900 })
    expect(push({})).toMatchObject({ phase: 'idle', startedAt: 0, endsAt: 0 })
    expect(push({ mode: 'stopwatch', isRunning: true })).toMatchObject({ phase: 'idle' })
  })
  it('a round without its start still has one, and "+5 min" makes the stretch longer', () => {
    expect(push({ isRunning: true, secondsLeft: 1800 })).toMatchObject({ stretchMin: 30, startedAt: NOW })
    expect(push({ isRunning: true, secondsLeft: 200, stretchMin: 5 })).toMatchObject({ stretchMin: 5, startedAt: NOW - 100_000 })
  })
  it('breaks: running, waiting, the garden, and one that ran out', () => {
    expect(push({ mode: 'break', isRunning: true, secondsLeft: 300, kept: 1 })).toMatchObject({ phase: 'rest', n: 1, endsAt: NOW + 300_000 })
    expect(push({ mode: 'break', secondsLeft: 300, kept: 1 })).toMatchObject({ phase: 'over', n: 1 })
    expect(push({ mode: 'garden', secondsLeft: 1200, kept: 4 })).toMatchObject({ phase: 'over', n: 4, of: 4 })
    expect(push({ kept: 1, currentRound: 2, restOver: true })).toMatchObject({ phase: 'restOver', n: 1, cycle: 1 }) // Start round moves it on
    expect(push({ kept: 4, currentRound: 1, restOver: true })).toMatchObject({ cycle: 4 })
    expect(push({ kept: 6, currentRound: 7, isRunning: true })).toMatchObject({ cycle: 4 }) // the long break was moved closer
  })
  it('what comes next leaves out the task under way and cuts long titles', () => {
    expect(push({}).queue).toEqual([{ id: 't2', title: 'x'.repeat(80), of: 2 }])
  })
})

describe('island → page', () => {
  const op = (focus: Partial<IslandState>) => ({ t: 'focus-state' as const, id: '' as const, at: NOW, rev: 5, focus: { phase: 'focus' as const, taskId: 't1', n: 2, of: 3, cycle: 2, startedAt: START, endsAt: 0, left: 0, stretchMin: 25, ...focus } })
  const context = { activeTask: { id: 't1', project_id: 'p1' }, block, tasks: [task('t1'), task('t2')], events: [] }
  const back = (focus: Partial<IslandState>, over = {}) => fromIsland(op(focus), NOW, DEFAULT_SETTINGS, { ...context, ...over })

  it('a running, a held, and a five-minutes-more round', () => {
    expect(back({ endsAt: NOW + 900_000 })).toMatchObject({ mode: 'pomodoro', isRunning: true, secondsLeft: 900, kept: 1, currentRound: 2, pomodoroStartIso: new Date(START).toISOString() })
    expect(back({ phase: 'paused', left: 120 })).toMatchObject({ mode: 'pomodoro', isRunning: false, secondsLeft: 120, kept: 1 })
    expect(back({ endsAt: NOW + 200_000, stretchMin: 5 })).toMatchObject({ stretchMin: 5, secondsLeft: 200, kept: 1 })
  })
  it('a round over waits for its break; the last one ends the plan', () => {
    expect(back({ phase: 'over' })).toMatchObject({ mode: 'break', isRunning: false, secondsLeft: 300, kept: 2, breakType: 'short' })
    expect(back({ phase: 'over', cycle: 4 })).toMatchObject({ breakType: 'long', secondsLeft: 1200 })
    expect(back({ phase: 'over', n: 3 })).toMatchObject({ mode: 'pomodoro', isRunning: false, kept: 3, secondsLeft: 1500 })
  })
  it('a break, one that ran out, and a phase that ran out on the way', () => {
    expect(back({ phase: 'rest', endsAt: NOW + 60_000 })).toMatchObject({ mode: 'break', isRunning: true, secondsLeft: 60, kept: 2 })
    expect(back({ phase: 'restOver' })).toMatchObject({ mode: 'pomodoro', isRunning: false, restOver: true, kept: 2, currentRound: 3 })
    expect(back({ phase: 'rest', endsAt: NOW - 1 })).toMatchObject({ restOver: true, currentRound: 3 })
    expect(back({ endsAt: NOW - 1 })).toMatchObject({ mode: 'break', isRunning: false, kept: 2 })
  })
  it('another task brings its own block, with the rounds the island showed', () => {
    const s = back({ taskId: 't2', n: 1, of: 2, cycle: 1, endsAt: NOW + 900_000 })
    expect(s).toMatchObject({ activeTask: { id: 't2', project_id: 'p1' }, kept: 0 })
    expect(s.block?.rounds).toBe(2)
  })
  it('finished: idle, and a ticked task is no longer the one in focus', () => {
    expect(back({ phase: 'finished' }, { doneIds: new Set(['t1']) })).toMatchObject({ mode: 'pomodoro', isRunning: false, activeTask: null, block: null, pomodoroStartIso: null })
    expect(back({ phase: 'idle', taskId: '' })).toMatchObject({ activeTask: { id: 't1' }, isRunning: false })
  })
})
