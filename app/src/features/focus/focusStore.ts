import { useEffect } from 'react'
import { create } from 'zustand'
import { logTimeEntry } from '../projects/api'
import { queryClient } from '../../lib/queryClient'
import { appZone } from '../../lib/appZone'
import { onPrefApplied, prefWritten } from '../../lib/prefs'
import { clockOptions } from '../../lib/clock'
import { playSound } from '../../lib/sounds'
import { focusIsland } from '../widgets/native'
import { afterFocusRound, nextFocusCycle, type FocusBlock } from './focusPlan'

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
}

// Every stretch of focus is logged once, by its start: on the iPhone both the page and the shell (the
// Dynamic Island, ./island) can find that the same round ran out.
const LOGGED_KEY = 'kf_focus_logged'
let loggedStarts: number[] = []

export function logFocusOnce(startMs: number, task: FocusTask | null, minutes: number, early = false): void {
  if (!Number.isFinite(startMs) || minutes <= 0 || loggedStarts.includes(startMs)) return
  let saved: number[] = []
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LOGGED_KEY) ?? '[]')
    if (Array.isArray(raw)) saved = raw.filter(Number.isFinite)
  } catch {
    /* the in-memory keys still cover the current session */
  }
  if (saved.includes(startMs)) return
  logTimeEntry(task?.project_id ?? null, task?.id ?? null, early ? 'Focused block (task completed)' : 'Pomodoro round completed', minutes, new Date(startMs).toISOString())
  loggedStarts = [...new Set([...saved, ...loggedStarts]), startMs].slice(-60)
  try {
    localStorage.setItem(LOGGED_KEY, JSON.stringify(loggedStarts))
  } catch {
    /* private mode */
  }
}

export interface FocusState {
  settings: FocusSettings
  mode: FocusMode
  isRunning: boolean
  secondsLeft: number
  stopwatchSeconds: number
  stopwatchStartIso: string
  stopwatchStartStr: string
  currentRound: number
  breakType: 'short' | 'long'
  activeTask: FocusTask | null
  pomodoroStartIso: string | null
  /** This stretch's own length (the island's "5 more min"); null = a whole round. */
  stretchMin: number | null
  /** A break ran out and the next round waits for a press. */
  restOver: boolean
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
  resetRound: () => void
  tick: (away?: boolean) => void
}

// A30: a round survives a reload — the service worker's auto-update reload, a closed tab, the Windows
// app restarting. The session is kept in localStorage on every change, with the moment it was written;
// on load it is restored, and the shell's ticker catches a running timer up on the time it was away
// (resumeAway). Settings keep their own key above.
const SESSION_KEY = 'kf_focus_session'
const MODES: readonly FocusMode[] = ['pomodoro', 'break', 'stopwatch', 'garden']
type Session = Pick<FocusState, 'mode' | 'isRunning' | 'secondsLeft' | 'stopwatchSeconds' | 'stopwatchStartIso' | 'stopwatchStartStr' | 'currentRound' | 'breakType' | 'activeTask' | 'pomodoroStartIso' | 'stretchMin' | 'restOver' | 'block' | 'kept'>

function loadSession(): { session: Partial<Session>; savedAt: number | null } {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as (Session & { savedAt?: unknown }) | null
    if (!raw || !MODES.includes(raw.mode) || typeof raw.secondsLeft !== 'number') return { session: {}, savedAt: null }
    const { savedAt, ...session } = raw
    return { session, savedAt: typeof savedAt === 'number' ? savedAt : null }
  } catch {
    return { session: {}, savedAt: null } // no storage (private mode, tests) or bad JSON: start fresh
  }
}
const restored = loadSession()

/** New settings, here or from another device: an idle pomodoro adopts a new round length at once; a
 * running one isn't yanked. */
function adopt(next: FocusSettings) {
  const { isRunning, mode, stretchMin } = useFocusStore.getState()
  useFocusStore.setState({ settings: next, ...(!isRunning && mode === 'pomodoro' && stretchMin === null ? { secondsLeft: next.focusRoundMin * 60 } : {}) })
}
onPrefApplied(SETTINGS_KEY, () => adopt(loadSettings()))

export const useFocusStore = create<FocusState>((set, get) => ({
  settings: loadSettings(),
  mode: 'pomodoro',
  isRunning: false,
  secondsLeft: loadSettings().focusRoundMin * 60,
  stopwatchSeconds: 0,
  stopwatchStartIso: '',
  // Punch 52: seeded '9:41' — the export's sample clock — so a stopwatch that had never run
  // still claimed a start time. Empty until an actual start stamps it.
  stopwatchStartStr: '',
  currentRound: 1,
  breakType: 'short',
  activeTask: null,
  pomodoroStartIso: null,
  stretchMin: null,
  restOver: false,
  block: null,
  kept: 0,
  ...restored.session,

  saveSettings: (next) => {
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
    set({
      mode,
      isRunning: false,
      pomodoroStartIso: null,
      stretchMin: null,
      restOver: false,
      secondsLeft: mode === 'pomodoro' ? settings.focusRoundMin * 60 : mode === 'break' ? settings.shortBreakMin * 60 : 0,
    })
  },

  setActiveTask: (activeTask) => set({ activeTask }),

  setBlock: (block) => set({ block, kept: 0, currentRound: 1, restOver: false }),

  togglePlay: () => {
    const { isRunning, mode, pomodoroStartIso, stopwatchSeconds } = get()
    if (!isRunning) {
      const now = new Date()
      if (mode === 'pomodoro' && !pomodoroStartIso) {
        // D3: a round past the block's plan ("Keep going" after the last) grows the block by a round.
        const { block, kept, settings } = get()
        if (block && kept >= block.rounds) {
          const end = new Date(Math.max(Date.parse(block.end), now.getTime() + settings.focusRoundMin * 60_000)).toISOString()
          set({ block: { ...block, rounds: kept + 1, end } })
        }
        set({ pomodoroStartIso: now.toISOString() })
        playSound('focus_start') // a fresh round, not a resume
      }
      if (mode === 'stopwatch' && stopwatchSeconds === 0) {
        set({
          stopwatchStartIso: now.toISOString(),
          stopwatchStartStr: now.toLocaleTimeString('en-US', { ...clockOptions(), timeZone: appZone() }),
        })
      }
    }
    set({ isRunning: !isRunning, restOver: false })
  },

  addFiveMinutes: () => set((s) => ({
    secondsLeft: s.secondsLeft + 5 * 60,
    // The iPhone's island logs the round by its own length, so the round grows with it.
    ...(focusIsland() && s.mode === 'pomodoro' ? { stretchMin: (s.stretchMin ?? s.settings.focusRoundMin) + 5 } : {}),
  })),

  resetRound: () => {
    const { settings, mode } = get()
    set({
      isRunning: false,
      pomodoroStartIso: null,
      stretchMin: null,
      restOver: false,
      secondsLeft: mode === 'pomodoro' ? settings.focusRoundMin * 60 : get().secondsLeft,
    })
  },

  tick: (away = false) => {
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
      if (s.activeTask) {
        const min = s.stretchMin ?? s.settings.focusRoundMin
        const start = s.pomodoroStartIso ? Date.parse(s.pomodoroStartIso) : Date.now() - min * 60_000
        logFocusOnce(start, s.activeTask, min)
        queryClient.invalidateQueries({ queryKey: ['time_entries'] })
        queryClient.invalidateQueries({ queryKey: ['projects'] })
      }
      // Punch 52: this used to `new Audio('/ds/assets/chime.mp3')` — a file that never existed
      // in the build, so the round-end chime was silent no matter what. It now goes through the
      // synthesised sound engine. Called unconditionally on purpose: playSound owns the master
      // toggle, the per-sound toggle, volume and quiet hours, so a check here would double-gate.
      if (!away || !focusIsland()) playSound('focus_end')
      set(afterFocusRound(s, s.settings, away))
      return
    }

    // break → back to a fresh focus round, advancing the round counter
    const isRunning = !away && s.settings.autoStartNextRound
    set({
      isRunning,
      mode: 'pomodoro',
      secondsLeft: s.settings.focusRoundMin * 60,
      currentRound: nextFocusCycle(s.currentRound, s.settings.roundsBeforeLongBreak),
      pomodoroStartIso: isRunning && focusIsland() ? new Date().toISOString() : null,
      restOver: !isRunning,
    })
  },
}))

useFocusStore.subscribe((s) => {
  const { mode, isRunning, secondsLeft, stopwatchSeconds, stopwatchStartIso, stopwatchStartStr, currentRound, breakType, activeTask, pomodoroStartIso, stretchMin, restOver, block, kept } = s
  const session: Session & { savedAt: number } = { mode, isRunning, secondsLeft, stopwatchSeconds, stopwatchStartIso, stopwatchStartStr, currentRound, breakType, activeTask, pomodoroStartIso, stretchMin, restOver, block, kept, savedAt: Date.now() }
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
let islandSyncAt = 0

/** A native deadline was already brought up to date before the page adopted it. */
export function applyIslandSession(session: Partial<Session>, now: number): void {
  away = null
  islandSyncAt = now
  useFocusStore.setState(session)
}

/** `seconds` went by. On the iPhone a gap means the phone slept: nothing starts by itself while nobody is there. */
export function advanceFocusTicker(seconds: number, island: boolean, hidden: boolean): void {
  if (island && (hidden || seconds > 2)) {
    resumeAway(seconds * 1000)
    return
  }
  for (let i = 0; i < seconds && useFocusStore.getState().isRunning; i++) useFocusStore.getState().tick()
}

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
      last = Math.max(last, islandSyncAt)
      const n = Math.floor((Date.now() - last) / 1000)
      last += n * 1000
      advanceFocusTicker(n, focusIsland(), document.visibilityState === 'hidden')
    }, 1000)
    return () => clearInterval(id)
  }, [isRunning])
}
