import { useEffect } from 'react'
import { create } from 'zustand'
import { logTimeEntry } from '../projects/api'
import { plantRow } from '../garden/api'
import { DEFAULT_SPECIES, plantSrc, speciesById, WITHERED_SRC, type Stage } from '../garden/species'
import { queryClient } from '../../lib/queryClient'
import { appZone } from '../../lib/appZone'
import { onPrefApplied, prefWritten } from '../../lib/prefs'
import { clockOptions } from '../../lib/clock'
import { playSound } from '../../lib/sounds'
import type { Task } from '../../lib/types'
import type { FocusBlock } from './focusPlan'

// R4-D3 (Kai's 2026-07-20 ruling): Focus needs "multiple ways to enter it" — a Focus action on
// a task's full-page detail, and a *mini* pomodoro that rides next to the task so he can stay on
// the task view. That only works if the timer outlives the Focus page, so the whole session
// lives here instead of in FocusPage's local state, and one ticker (mounted in the shell) drives
// it wherever the user navigates.

export interface FocusSettings {
  focusRoundMin: number
  shortBreakMin: number
  longBreakMin: number
  roundsBeforeLongBreak: number
  // R4-18: these two had toggles in the settings sheet but nothing ever read them —
  // dead controls. tick() now honors both.
  autoStartNextRound: boolean
  autoStartBreaks: boolean
  gentleChime: boolean
  gardenViewOnLongBreaks: boolean
  // Focus D3: a block's rounds fill it (else one round from now), and the pill rides other pages.
  fitBlock: boolean
  pill: boolean
  seedSpecies: string
}

export const DEFAULT_SETTINGS: FocusSettings = {
  focusRoundMin: 25,
  shortBreakMin: 5,
  longBreakMin: 20,
  roundsBeforeLongBreak: 4,
  autoStartNextRound: true,
  autoStartBreaks: true,
  gentleChime: false,
  gardenViewOnLongBreaks: true,
  fitBlock: true,
  pill: true,
  seedSpecies: DEFAULT_SPECIES,
}

const SETTINGS_KEY = 'kf_focus_settings'

function loadSettings(): FocusSettings {
  try {
    const stored = localStorage.getItem(SETTINGS_KEY)
    // Spread over defaults so a settings object saved before a field existed still boots.
    return stored ? { ...DEFAULT_SETTINGS, ...JSON.parse(stored) } : DEFAULT_SETTINGS
  } catch {
    return DEFAULT_SETTINGS
  }
}

export type FocusMode = 'pomodoro' | 'break' | 'stopwatch' | 'garden'

interface FocusTask {
  id: string
  project_id: string | null
  /** Kept with the session: a round that ended while the app was closed is planted before the tasks are back. */
  area_id?: string | null
}

interface FocusState {
  settings: FocusSettings
  mode: FocusMode
  isRunning: boolean
  secondsLeft: number
  roundSec: number
  roundSpecies: string | null
  stopwatchSeconds: number
  stopwatchStartIso: string
  stopwatchStartStr: string
  currentRound: number
  breakType: 'short' | 'long'
  activeTask: FocusTask | null
  pomodoroStartIso: string | null
  /** Focus D3: the block the session runs in, split into rounds (./focusPlan), and the rounds kept in it. */
  block: FocusBlock | null
  kept: number

  saveSettings: (s: FocusSettings) => void
  setMode: (m: FocusMode) => void
  setActiveTask: (t: FocusTask | null) => void
  /** A new block: its rounds start from the first, none kept. */
  setBlock: (b: FocusBlock | null) => void
  togglePlay: () => void
  addFiveMinutes: () => void
  elapsedSec: () => number
  giveUp: () => void
  harvest: (task?: FocusTask | null) => void
  stopAndLog: (note?: string, task?: FocusTask | null) => void
  discardStopwatch: () => void
  resetRound: () => void
  tick: (wasAway?: boolean) => void
}

// A30: a round survives a reload — the service worker's auto-update reload, a closed tab, the Windows
// app restarting. The session is kept in localStorage on every change, with the moment it was written;
// on load it is restored, and the shell's ticker catches a running timer up on the time it was away
// (resumeAway). Settings keep their own key above.
const SESSION_KEY = 'kf_focus_session'
const MODES: readonly FocusMode[] = ['pomodoro', 'break', 'stopwatch', 'garden']
type Session = Pick<FocusState, 'mode' | 'isRunning' | 'secondsLeft' | 'roundSec' | 'roundSpecies' | 'stopwatchSeconds' | 'stopwatchStartIso' | 'stopwatchStartStr' | 'currentRound' | 'breakType' | 'activeTask' | 'pomodoroStartIso' | 'block' | 'kept'>

function knownSpecies(id: string): string {
  return speciesById(id)?.id ?? DEFAULT_SPECIES
}

const GROWTH_STAGES: readonly Stage[] = ['seed', 'sprout', 'sapling', 'young', 'mature', 'budding', 'grown']

function preloadTree(species: string): void {
  if (typeof Image === 'undefined') return
  for (const stage of GROWTH_STAGES) new Image().src = plantSrc(species, stage)
  new Image().src = WITHERED_SRC
}

function loadSession(settings: FocusSettings): { session: Partial<Session>; savedAt: number | null } {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as (Session & { savedAt?: number }) | null
    if (!raw || !MODES.includes(raw.mode) || typeof raw.secondsLeft !== 'number') return { session: {}, savedAt: null }
    const { savedAt: stamp, ...session } = raw
    const savedAt = typeof stamp === 'number' ? stamp : null
    const plannedSec = settings.focusRoundMin * 60
    session.roundSec ??= Math.max(plannedSec, session.secondsLeft)
    if (session.mode === 'pomodoro' && (session.pomodoroStartIso || session.isRunning || (raw.roundSpecies === undefined && session.secondsLeft < plannedSec))) {
      // Older auto-started rounds could run without a saved start time.
      session.pomodoroStartIso ||= new Date((savedAt ?? Date.now()) - Math.max(0, session.roundSec - session.secondsLeft) * 1000).toISOString()
      session.roundSpecies = knownSpecies(session.roundSpecies ?? settings.seedSpecies)
    } else {
      session.pomodoroStartIso = null
    }
    return { session, savedAt }
  } catch {
    return { session: {}, savedAt: null } // no storage (private mode, tests) or bad JSON: start fresh
  }
}
const initialSettings = loadSettings()
const restored = loadSession(initialSettings)

/** New settings, here or from another device: an idle pomodoro adopts a new round length at once; a
 * started one keeps its clock, even when paused. */
function adopt(next: FocusSettings) {
  const { pomodoroStartIso, mode } = useFocusStore.getState()
  const roundSec = next.focusRoundMin * 60
  useFocusStore.setState({ settings: next, ...(mode === 'pomodoro' && !pomodoroStartIso ? { secondsLeft: roundSec, roundSec } : {}) })
}
onPrefApplied(SETTINGS_KEY, () => adopt(loadSettings()))

function plantPartialRound(s: FocusState, outcome: 'grown' | 'wilted', task: FocusTask | null): void {
  const elapsed = s.elapsedSec()
  if (!s.pomodoroStartIso || elapsed < 60) return
  const minutes = outcome === 'grown' ? Math.ceil(elapsed / 60) : Math.round(elapsed / 60)
  plantRow(s.roundSpecies ?? knownSpecies(s.settings.seedSpecies), outcome, minutes, s.pomodoroStartIso, task)
}

export const useFocusStore = create<FocusState>((set, get) => ({
  settings: initialSettings,
  mode: 'pomodoro',
  isRunning: false,
  secondsLeft: initialSettings.focusRoundMin * 60,
  roundSec: initialSettings.focusRoundMin * 60,
  roundSpecies: null,
  stopwatchSeconds: 0,
  stopwatchStartIso: '',
  // Punch 52: seeded '9:41' — the export's sample clock — so a stopwatch that had never run
  // still claimed a start time. Empty until an actual start stamps it.
  stopwatchStartStr: '',
  currentRound: 1,
  breakType: 'short',
  activeTask: null,
  pomodoroStartIso: null,
  block: null,
  kept: 0,
  ...restored.session,

  saveSettings: (next) => {
    if (next === DEFAULT_SETTINGS) next = { ...next, seedSpecies: get().settings.seedSpecies }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      prefWritten(SETTINGS_KEY) // they follow the person (lib/prefs)
    } catch {
      /* private mode */
    }
    adopt(next)
  },

  setMode: (mode) => {
    const { settings } = get()
    const roundSec = settings.focusRoundMin * 60
    set({
      mode,
      isRunning: false,
      secondsLeft: mode === 'pomodoro' ? roundSec : mode === 'break' ? settings.shortBreakMin * 60 : 0,
      roundSec,
      roundSpecies: null,
      pomodoroStartIso: null,
    })
  },

  setActiveTask: (task) => {
    const cached = task && queryClient.getQueryData<Task[]>(['tasks'])?.find((t) => t.id === task.id)
    set({ activeTask: cached ? { ...task, area_id: cached.area_id } : task })
  },

  setBlock: (block) => set({ block, kept: 0, currentRound: 1 }),

  togglePlay: () => {
    const { isRunning, mode, pomodoroStartIso, stopwatchSeconds } = get()
    if (!isRunning) {
      const now = new Date()
      if (mode === 'pomodoro' && !pomodoroStartIso) {
        // D3: a round past the block's plan ("Keep going" after the last) grows the block by a round.
        const { block, kept, roundSec, settings } = get()
        const nextBlock = block && kept >= block.rounds
          ? { ...block, rounds: kept + 1, end: new Date(Math.max(Date.parse(block.end), now.getTime() + roundSec * 1000)).toISOString() }
          : block
        const roundSpecies = knownSpecies(settings.seedSpecies)
        set({ block: nextBlock, pomodoroStartIso: now.toISOString(), roundSpecies, isRunning: true })
        preloadTree(roundSpecies)
        playSound('focus_start') // a fresh round, not a resume
        return
      }
      if (mode === 'stopwatch' && stopwatchSeconds === 0 && !get().stopwatchStartIso) {
        set({
          stopwatchStartIso: now.toISOString(),
          stopwatchStartStr: now.toLocaleTimeString('en-US', { ...clockOptions(), timeZone: appZone() }),
          isRunning: true,
        })
        return
      }
    }
    set({ isRunning: !isRunning })
  },

  addFiveMinutes: () => set((s) => ({ secondsLeft: s.secondsLeft + 300, roundSec: s.roundSec + 300 })),

  elapsedSec: () => {
    const { mode, pomodoroStartIso, roundSec, secondsLeft } = get()
    return mode === 'pomodoro' && pomodoroStartIso ? Math.max(0, roundSec - secondsLeft) : 0
  },

  giveUp: () => {
    const s = get()
    plantPartialRound(s, 'wilted', s.activeTask)
    s.resetRound()
  },

  harvest: (task = get().activeTask) => {
    const s = get()
    plantPartialRound(s, 'grown', task)
    s.resetRound()
  },

  stopAndLog: (note = '', task = get().activeTask) => {
    const s = get()
    if (s.mode !== 'stopwatch' || s.stopwatchSeconds === 0) return
    const minutes = Math.round(s.stopwatchSeconds / 60)
    const start = s.stopwatchStartIso || new Date(Date.now() - s.stopwatchSeconds * 1000).toISOString()
    if (s.stopwatchSeconds >= 600) plantRow(knownSpecies(s.settings.seedSpecies), 'grown', minutes, start, task)
    if (minutes > 0 && task) logTimeEntry(task.project_id, task.id, note || 'Stopwatch session', minutes, start)
    s.discardStopwatch()
    void queryClient.invalidateQueries({ queryKey: ['time_entries'] })
    void queryClient.invalidateQueries({ queryKey: ['projects'] })
  },

  discardStopwatch: () => {
    if (get().mode !== 'stopwatch') return
    set({ isRunning: false, stopwatchSeconds: 0, stopwatchStartIso: '', stopwatchStartStr: '', roundSpecies: null })
  },

  resetRound: () => {
    const { settings, mode } = get()
    const roundSec = settings.focusRoundMin * 60
    set({
      isRunning: false,
      pomodoroStartIso: null,
      roundSpecies: null,
      ...(mode === 'pomodoro' ? { secondsLeft: roundSec, roundSec } : {}),
    })
  },

  tick: (wasAway = false) => {
    const s = get()
    if (!s.isRunning) return

    if (s.mode === 'stopwatch') {
      set({ stopwatchSeconds: s.stopwatchSeconds + 1 })
      return
    }

    if (s.secondsLeft > 1) {
      set({ secondsLeft: s.secondsLeft - 1 })
      return
    }

    // ── the round just ran out ──
    if (s.mode === 'pomodoro') {
      const minutes = s.roundSec / 60
      const start = s.pomodoroStartIso || new Date(Date.now() - s.roundSec * 1000).toISOString()
      const roundSpecies = s.roundSpecies ?? knownSpecies(s.settings.seedSpecies)
      plantRow(roundSpecies, 'grown', minutes, start, s.activeTask)
      if (s.activeTask) {
        logTimeEntry(s.activeTask.project_id, s.activeTask.id, 'Pomodoro round completed', Math.round(minutes), start)
        queryClient.invalidateQueries({ queryKey: ['time_entries'] })
        queryClient.invalidateQueries({ queryKey: ['projects'] })
      }
      // Punch 52: this used to `new Audio('/ds/assets/chime.mp3')` — a file that never existed
      // in the build, so the round-end chime was silent no matter what. It now goes through the
      // synthesised sound engine. Called unconditionally on purpose: playSound owns the master
      // toggle, the per-sound toggle, volume and quiet hours, so a check here would double-gate.
      playSound('focus_end')

      // D3: the block's last round kept — done for the day (no break after it).
      const kept = s.kept + 1
      if (s.block && kept >= s.block.rounds) {
        const roundSec = s.settings.focusRoundMin * 60
        set({ isRunning: false, pomodoroStartIso: null, roundSpecies, kept, secondsLeft: roundSec, roundSec })
        return
      }

      const long = s.currentRound >= s.settings.roundsBeforeLongBreak
      const toGarden = long && s.settings.gardenViewOnLongBreaks
      set({
        // The garden view is a place to rest, not a countdown — never auto-run into it.
        isRunning: s.settings.autoStartBreaks && !toGarden && !wasAway,
        pomodoroStartIso: null,
        roundSpecies,
        kept,
        breakType: long ? 'long' : 'short',
        mode: toGarden ? 'garden' : 'break',
        secondsLeft: (long ? s.settings.longBreakMin : s.settings.shortBreakMin) * 60,
      })
      return
    }

    // break → back to a fresh focus round, advancing the round counter
    const isRunning = s.settings.autoStartNextRound && !wasAway
    const roundSec = s.settings.focusRoundMin * 60
    const roundSpecies = isRunning ? knownSpecies(s.settings.seedSpecies) : null
    set({
      isRunning,
      mode: 'pomodoro',
      secondsLeft: roundSec,
      roundSec,
      roundSpecies,
      pomodoroStartIso: isRunning ? new Date().toISOString() : null,
      currentRound: s.currentRound >= s.settings.roundsBeforeLongBreak ? 1 : s.currentRound + 1,
    })
    if (roundSpecies) preloadTree(roundSpecies)
  },
}))

useFocusStore.subscribe((s) => {
  const { mode, isRunning, secondsLeft, roundSec, roundSpecies, stopwatchSeconds, stopwatchStartIso, stopwatchStartStr, currentRound, breakType, activeTask, pomodoroStartIso, block, kept } = s
  const session: Session & { savedAt: number } = { mode, isRunning, secondsLeft, roundSec, roundSpecies, stopwatchSeconds, stopwatchStartIso, stopwatchStartStr, currentRound, breakType, activeTask, pomodoroStartIso, block, kept, savedAt: Date.now() }
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    /* private mode: a reload starts fresh, as before */
  }
})

/** A running timer restored after a reload catches up on the time it was away, up to the end of its
 * phase: a phase that ran out meanwhile ends there (a pomodoro logs its round, as tick() does), and
 * what follows waits, paused — nobody was there to start it. A stopwatch just adds the time. */
export function resumeAway(awayMs: number): void {
  const s = useFocusStore.getState()
  const n = Math.floor(awayMs / 1000)
  if (!s.isRunning || n <= 0) return
  if (s.mode === 'stopwatch') return useFocusStore.setState({ stopwatchSeconds: s.stopwatchSeconds + n })
  if (n < s.secondsLeft) return useFocusStore.setState({ secondsLeft: s.secondsLeft - n })
  useFocusStore.setState({ secondsLeft: 1 })
  s.tick(true)
}

// The restored session's age, caught up once by the first ticker mount (StrictMode mounts twice).
let away = restored.savedAt

/** Mounted once in the shell so a running session keeps ticking across route changes. */
export function useFocusTicker(): void {
  const isRunning = useFocusStore((s) => s.isRunning)
  useEffect(() => {
    if (away === null) return
    resumeAway(Date.now() - away)
    away = null
  }, [])
  useEffect(() => {
    if (!isRunning) return
    // A hidden window's timers are throttled (a minimized tab, the Windows app closed to its tray:
    // down to one run a minute), so each run ticks once per whole second that actually passed.
    let last = Date.now()
    const id = setInterval(() => {
      const n = Math.floor((Date.now() - last) / 1000)
      last += n * 1000
      for (let i = 0; i < n && useFocusStore.getState().isRunning; i++) useFocusStore.getState().tick()
    }, 1000)
    return () => clearInterval(id)
  }, [isRunning])
}
