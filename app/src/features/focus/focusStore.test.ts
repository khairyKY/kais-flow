import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../projects/api', () => ({ logTimeEntry: vi.fn() }))
vi.mock('../garden/api', () => ({ plantRow: vi.fn() }))
vi.mock('../tasks/api', () => ({ completeTaskWithUndo: vi.fn() }))
vi.mock('../../lib/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn(), getQueryData: vi.fn(() => [{ id: 't-area', area_id: 'a1' }]) } }))
// The tick loop rings the round-end chime; a unit test has no business booting an audio engine.
vi.mock('../../lib/sounds', () => ({ playSound: vi.fn() }))

import { useFocusStore, DEFAULT_SETTINGS, resumeAway } from './focusStore'
import { logTimeEntry } from '../projects/api'
import { plantRow } from '../garden/api'
import { completeTaskWithUndo } from '../tasks/api'
import { applyFocusCommand, focusSnapshot } from '../tray/focusChannel'
import { inRound } from '../tray/focusMirror'
import { checkOffFocus } from './checkOff'
import type { Task } from '../../lib/types'

const start = '2026-10-13T08:00:00.000Z'
const task = { id: 't1', project_id: 'p1' } as Task

beforeEach(() => vi.clearAllMocks())

const reset = (over: Partial<ReturnType<typeof useFocusStore.getState>> = {}) =>
  useFocusStore.setState({
    settings: { ...DEFAULT_SETTINGS },
    mode: 'pomodoro',
    isRunning: true,
    secondsLeft: 5,
    roundSec: 1500,
    roundSpecies: 'olive',
    stopwatchSeconds: 0,
    stopwatchStartIso: '',
    stopwatchStartStr: '',
    currentRound: 1,
    breakType: 'short',
    activeTask: null,
    pomodoroStartIso: null,
    block: null,
    kept: 0,
    ...over,
  })

describe('focusStore tick', () => {
  beforeEach(() => reset())

  it('focus D3: a round kept in a block counts, and the last round of the block ends the day (no break)', () => {
    const block = { title: 'Deep work', start: 'a', end: 'b', srcStart: 'a', srcEnd: 'b', color: 'var(--blk-iris)', ink: 'var(--blk-iris-ink)', rounds: 2, fill: true, fromCalendar: true, eventId: 'e1' }
    reset({ secondsLeft: 1, block, kept: 0 })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState()).toMatchObject({ mode: 'break', kept: 1 })
    reset({ secondsLeft: 1, block, kept: 1, pomodoroStartIso: 'x' })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState()).toMatchObject({ mode: 'pomodoro', isRunning: false, kept: 2, pomodoroStartIso: null })
    expect(plantRow).toHaveBeenCalledTimes(2)
  })

  it.each([0, 5])('plants and logs exactly once after a %i-minute extension', (extra) => {
    reset({ secondsLeft: 1, activeTask: task, pomodoroStartIso: start, roundSpecies: 'mint' })
    if (extra) {
      useFocusStore.getState().addFiveMinutes()
      expect(useFocusStore.getState()).toMatchObject({ secondsLeft: 301, roundSec: 1800 })
      expect(useFocusStore.getState().elapsedSec()).toBe(1499)
      for (let i = 0; i < 300; i++) useFocusStore.getState().tick()
    }
    useFocusStore.getState().tick()
    useFocusStore.getState().tick()
    expect(plantRow).toHaveBeenCalledTimes(1)
    expect(plantRow).toHaveBeenCalledWith('mint', 'grown', 25 + extra, start, expect.objectContaining({ id: task.id }))
    expect(logTimeEntry).toHaveBeenCalledTimes(1)
    expect(logTimeEntry).toHaveBeenCalledWith('p1', 't1', 'Pomodoro round completed', 25 + extra, start)
  })

  it('counts down while time remains', () => {
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().secondsLeft).toBe(4)
  })

  it('does nothing when paused', () => {
    reset({ isRunning: false })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().secondsLeft).toBe(5)
  })

  it('rolls a finished focus round into a short break before the long-break threshold', () => {
    reset({ secondsLeft: 1, currentRound: 1 })
    useFocusStore.getState().tick()
    const s = useFocusStore.getState()
    expect(s.mode).toBe('break')
    expect(s.breakType).toBe('short')
    expect(s.secondsLeft).toBe(DEFAULT_SETTINGS.shortBreakMin * 60)
  })

  it('opens the garden on the long break when that setting is on', () => {
    reset({ secondsLeft: 1, currentRound: DEFAULT_SETTINGS.roundsBeforeLongBreak })
    useFocusStore.getState().tick()
    const s = useFocusStore.getState()
    expect(s.mode).toBe('garden')
    expect(s.breakType).toBe('long')
    expect(s.isRunning).toBe(false) // the garden is a rest, never auto-running
  })

  it('honors autoStartBreaks=false by pausing at the break instead of running into it', () => {
    reset({
      secondsLeft: 1,
      currentRound: 1,
      settings: { ...DEFAULT_SETTINGS, autoStartBreaks: false },
    })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().isRunning).toBe(false)
  })

  it('advances the round counter when a break ends, and wraps after the long break', () => {
    reset({ mode: 'break', secondsLeft: 1, currentRound: 2 })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().currentRound).toBe(3)
    expect(useFocusStore.getState()).toMatchObject({ isRunning: true, roundSec: 1500, roundSpecies: 'olive', pomodoroStartIso: expect.any(String) })

    reset({ mode: 'break', secondsLeft: 1, currentRound: DEFAULT_SETTINGS.roundsBeforeLongBreak })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().currentRound).toBe(1)
  })

  it('counts up in stopwatch mode instead of down', () => {
    reset({ mode: 'stopwatch', stopwatchSeconds: 7 })
    useFocusStore.getState().tick()
    expect(useFocusStore.getState().stopwatchSeconds).toBe(8)
  })
})

describe('a focus round survives a reload (A30)', () => {
  beforeEach(() => reset())

  it('a running round catches up on the time it was away', () => {
    reset({ secondsLeft: 600 })
    resumeAway(60_400)
    expect(useFocusStore.getState()).toMatchObject({ mode: 'pomodoro', isRunning: true, secondsLeft: 540 })
  })

  it('a round that ran out meanwhile ends there — logged once, from its real start — and the break waits', () => {
    vi.mocked(logTimeEntry).mockClear()
    reset({ secondsLeft: 600, activeTask: { id: 't1', project_id: 'p1' }, pomodoroStartIso: '2026-10-13T08:00:00.000Z' })
    resumeAway(3 * 3_600_000) // closed for three hours
    expect(useFocusStore.getState()).toMatchObject({ mode: 'break', isRunning: false, secondsLeft: DEFAULT_SETTINGS.shortBreakMin * 60, pomodoroStartIso: null })
    expect(logTimeEntry).toHaveBeenCalledTimes(1)
    expect(logTimeEntry).toHaveBeenCalledWith('p1', 't1', 'Pomodoro round completed', DEFAULT_SETTINGS.focusRoundMin, '2026-10-13T08:00:00.000Z')
    resumeAway(3 * 3_600_000)
    expect(plantRow).toHaveBeenCalledTimes(1)
    expect(plantRow).toHaveBeenCalledWith('olive', 'grown', 25, start, expect.objectContaining({ id: 't1' }))
  })

  it('waits at a fresh pomodoro when a break expires while away', () => {
    reset({ mode: 'break', secondsLeft: 15 })
    resumeAway(30_000)
    expect(useFocusStore.getState()).toMatchObject({ mode: 'pomodoro', isRunning: false, roundSec: 1500, secondsLeft: 1500, roundSpecies: null, pomodoroStartIso: null })
    expect(plantRow).not.toHaveBeenCalled()
  })

  it('a stopwatch adds the time; a paused timer is left as it was', () => {
    reset({ mode: 'stopwatch', stopwatchSeconds: 100 })
    resumeAway(30_000)
    expect(useFocusStore.getState().stopwatchSeconds).toBe(130)
    reset({ isRunning: false, secondsLeft: 600 })
    resumeAway(60_000)
    expect(useFocusStore.getState()).toMatchObject({ isRunning: false, secondsLeft: 600 })
  })

  it('the session is written on every change and comes back on load', async () => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) })
    try {
      reset({ secondsLeft: 300, roundSec: 1800, roundSpecies: 'mint', activeTask: { id: 't1', project_id: null }, pomodoroStartIso: start })
      const row = JSON.parse(saved.get('kf_focus_session')!)
      expect(row).toMatchObject({ mode: 'pomodoro', isRunning: true, secondsLeft: 300, activeTask: { id: 't1' } })
      expect(typeof row.savedAt).toBe('number')
      vi.resetModules()
      const reloaded = await import('./focusStore')
      expect(reloaded.useFocusStore.getState()).toMatchObject({ mode: 'pomodoro', isRunning: true, secondsLeft: 300, roundSec: 1800, roundSpecies: 'mint', activeTask: { id: 't1', project_id: null }, pomodoroStartIso: start })
      saved.set('kf_focus_settings', JSON.stringify({ seedSpecies: 'jasmine' }))
      saved.set('kf_focus_session', JSON.stringify({ mode: 'pomodoro', isRunning: false, secondsLeft: 1600, pomodoroStartIso: start, savedAt: Date.now() }))
      vi.resetModules()
      expect((await import('./focusStore')).useFocusStore.getState()).toMatchObject({ roundSec: 1600, roundSpecies: 'jasmine', secondsLeft: 1600, pomodoroStartIso: start })
      saved.set('kf_focus_session', '{"mode":"nap"}') // not a session this build wrote: start fresh
      vi.resetModules()
      expect((await import('./focusStore')).useFocusStore.getState()).toMatchObject({ mode: 'pomodoro', isRunning: false, activeTask: null })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('ending a round early', () => {
  beforeEach(() => reset({ activeTask: task, pomodoroStartIso: start, roundSpecies: 'mint' }))

  it('gives up at 59 seconds without a tree or time entry', () => {
    useFocusStore.setState({ secondsLeft: 1441 })
    useFocusStore.getState().giveUp()
    expect(plantRow).not.toHaveBeenCalled()
    expect(logTimeEntry).not.toHaveBeenCalled()
    expect(useFocusStore.getState()).toMatchObject({ pomodoroStartIso: null, roundSpecies: null, isRunning: false, secondsLeft: 1500 })
  })

  it('gives up at 61 seconds and wilts only once', () => {
    useFocusStore.setState({ secondsLeft: 1439 })
    useFocusStore.getState().giveUp()
    useFocusStore.getState().giveUp()
    expect(plantRow).toHaveBeenCalledExactlyOnceWith('mint', 'wilted', 1, start, expect.objectContaining({ id: 't1' }))
    expect(logTimeEntry).not.toHaveBeenCalled()
  })

  it.each([true, false])('checking off a round records elapsed work and harvests (running: %s)', (isRunning) => {
    useFocusStore.setState({ isRunning, secondsLeft: 1739, roundSec: 1800 })
    checkOffFocus(task)
    useFocusStore.getState().harvest()
    expect(plantRow).toHaveBeenCalledExactlyOnceWith('mint', 'grown', 2, start, expect.objectContaining({ id: 't1' }))
    expect(logTimeEntry).toHaveBeenCalledExactlyOnceWith('p1', 't1', 'Focused block (task completed)', 2, start)
    expect(completeTaskWithUndo).toHaveBeenCalledWith(task)
    expect(useFocusStore.getState()).toMatchObject({ pomodoroStartIso: null, roundSpecies: null, isRunning: false, secondsLeft: 1500 })
  })

  it('tray Stop wilts a paused round whose extension leaves more time than the preset', () => {
    useFocusStore.setState({ isRunning: false, secondsLeft: 1739, roundSec: 1800 })
    expect(focusSnapshot()).toMatchObject({ roundMin: 30, roundSec: 1800 })
    expect(inRound(focusSnapshot())).toBe(true)
    applyFocusCommand({ type: 'stop' })
    expect(plantRow).toHaveBeenCalledExactlyOnceWith('mint', 'wilted', 1, start, expect.objectContaining({ id: 't1' }))
    expect(logTimeEntry).not.toHaveBeenCalled()
  })

  it('Stop & log plants a stopwatch of ten minutes, and a repeat or discard adds nothing', () => {
    reset({ mode: 'stopwatch', activeTask: task, stopwatchSeconds: 630, stopwatchStartIso: start, settings: { ...DEFAULT_SETTINGS, seedSpecies: 'mint' } })
    useFocusStore.getState().stopAndLog('Reading')
    useFocusStore.getState().stopAndLog('Reading')
    useFocusStore.setState({ stopwatchSeconds: 600, stopwatchStartIso: start })
    useFocusStore.getState().discardStopwatch()
    expect(plantRow).toHaveBeenCalledExactlyOnceWith('mint', 'grown', 11, start, expect.objectContaining({ id: 't1' }))
    expect(logTimeEntry).toHaveBeenCalledExactlyOnceWith('p1', 't1', 'Reading', 11, start)
  })

  it.each([[59, 1], [599, 10]])('logs %i stopwatch seconds as before and plants nothing', (seconds, minutes) => {
    reset({ mode: 'stopwatch', activeTask: task, stopwatchSeconds: seconds, stopwatchStartIso: start })
    useFocusStore.getState().stopAndLog()
    expect(plantRow).not.toHaveBeenCalled()
    expect(logTimeEntry).toHaveBeenCalledExactlyOnceWith('p1', 't1', 'Stopwatch session', minutes, start)
  })
})

describe('seed and round settings', () => {
  it('preserves a paused round when settings change and keeps the chosen seed on classic reset', () => {
    reset({ isRunning: false, secondsLeft: 1590, roundSec: 1800, roundSpecies: 'mint', pomodoroStartIso: start })
    useFocusStore.getState().saveSettings({ ...DEFAULT_SETTINGS, focusRoundMin: 15, seedSpecies: 'jasmine' })
    useFocusStore.getState().saveSettings(DEFAULT_SETTINGS)
    expect(useFocusStore.getState()).toMatchObject({ secondsLeft: 1590, roundSec: 1800, pomodoroStartIso: start, roundSpecies: 'mint', settings: { focusRoundMin: 25, seedSpecies: 'jasmine' } })
  })

  it('falls back to olive for an unknown seed and preloads stage images on a fresh start', () => {
    const sources: string[] = []
    vi.stubGlobal('Image', class { set src(src: string) { sources.push(src) } })
    try {
      reset({ settings: { ...DEFAULT_SETTINGS, seedSpecies: 'unknown' }, isRunning: false, secondsLeft: 1500, roundSpecies: null })
      useFocusStore.getState().togglePlay()
      expect(useFocusStore.getState().roundSpecies).toBe('olive')
      expect(sources).toHaveLength(8)
      expect(sources).toContain('/ds/assets/garden/olive/grown.png')
      expect(sources).toContain('/ds/assets/garden/withered.png')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// A round that ran out while the app was closed is planted before the task list is back.
it('keeps the task’s Area with the session', () => {
  useFocusStore.getState().setActiveTask({ id: 't-area', project_id: null })
  expect(useFocusStore.getState().activeTask).toEqual({ id: 't-area', project_id: null, area_id: 'a1' })
  useFocusStore.getState().setActiveTask({ id: 'unknown', project_id: null })
  expect(useFocusStore.getState().activeTask).toEqual({ id: 'unknown', project_id: null })
})
