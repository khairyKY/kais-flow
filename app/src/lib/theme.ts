import { create } from 'zustand'
import { syncShellChrome, syncThemeColor } from './platform'
import { onPrefApplied } from './prefs'
import { motionOnNow } from './motion'

// Day / Night — the two token themes (colors.css :root vs colors.dark.css
// [data-theme="night"]). Appearance is a device preference, so it lives in
// localStorage (instant, works pre-auth and offline); the choice behind it (Settings › Theme,
// `kf_theme_mode`) follows the person across devices through lib/prefsSync.
// index.html carries a tiny inline script that applies the saved value before
// first paint; this store keeps the DOM and any control in sync thereafter.

export type Theme = 'day' | 'night'
const KEY = 'kf_theme'

function read(): Theme {
  try {
    return localStorage.getItem(KEY) === 'night' ? 'night' : 'day'
  } catch {
    return 'day'
  }
}

function apply(theme: Theme) {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
  syncShellChrome(theme) // M1: the Android shell's bar strips follow Day/Night
  // The iOS status bar, too — a task later, so reading the new page colour never forces a style pass inside a
  // theme cross-fade's update (O12's view transition).
  if (typeof window !== 'undefined') window.setTimeout(() => syncThemeColor(), 0)
}

/** O12 — a real change of theme (a pick, another device, Auto at sunset) cross-fades the whole page
 * (~250ms, a root view transition; tokens/motion.css) instead of flipping in one frame. Decorative:
 * Effects on and no reduced motion only, and only where the browser has view transitions. */
function applyEased(theme: Theme) {
  const root = typeof document !== 'undefined' ? document.documentElement : null
  if (!root || root.dataset.theme === theme || !document.startViewTransition || !motionOnNow()) return apply(theme)
  document.startViewTransition(() => apply(theme))
}

interface ThemeState {
  theme: Theme
  toggle: () => void
  setTheme: (t: Theme) => void
}

export const useTheme = create<ThemeState>((set, get) => {
  apply(read()) // reconcile the DOM in case the inline pre-paint script didn't run
  return {
    theme: read(),
    toggle: () => get().setTheme(get().theme === 'night' ? 'day' : 'night'),
    setTheme: (t) => {
      try {
        localStorage.setItem(KEY, t)
      } catch {
        /* private mode — session-only theme is fine */
      }
      applyEased(t)
      set({ theme: t })
    },
  }
})

/** Light / Dark / Auto (Settings › Theme). Synced; Auto follows each device's own system. */
export const THEME_MODE_KEY = 'kf_theme_mode'
export type ThemeMode = 'light' | 'dark' | 'auto'
export function readThemeMode(): ThemeMode {
  try {
    const m = localStorage.getItem(THEME_MODE_KEY)
    return m === 'dark' || m === 'auto' ? m : m === 'light' ? 'light' : read() === 'night' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}
export function themeOfMode(mode: ThemeMode): Theme {
  if (mode === 'auto') return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'
  return mode === 'dark' ? 'night' : 'day'
}
// Another device picked a theme: wear it here.
onPrefApplied(THEME_MODE_KEY, () => useTheme.getState().setTheme(themeOfMode(readThemeMode())))

// ── Paper texture (punch 53, Settings › Paper texture): the grain's opacity on <html>, which the pages'
// grain (.kf-page::after, features/projects/xfx.css) reads. index.html applies it before first paint. ──
export const GRAIN_KEY = 'kf_grain'
export function readGrainPct(): number {
  try {
    const raw = localStorage.getItem(GRAIN_KEY)
    const n = Number(raw)
    if (raw !== null && Number.isFinite(n)) return Math.min(100, Math.max(0, Math.round(n)))
  } catch {
    /* private mode */
  }
  return 50 // matches the grain's shipped opacity 0.5
}
export function applyGrainPct(pct: number): void {
  if (typeof document !== 'undefined') document.documentElement.style.setProperty('--kf-grain-opacity', String(pct / 100))
}
onPrefApplied(GRAIN_KEY, () => applyGrainPct(readGrainPct()))

// ── Style (Kai 2026-12-18): the bound-journal look, or Bubbly (styles/bubbly/, scoped to
// [data-theme-style="bubbly"] so it is inert until picked). Synced like Theme; index.html applies it before first paint. ──
export const STYLE_KEY = 'kf_style'
export type ThemeStyle = 'journal' | 'bubbly' | 'glass'
export function readThemeStyle(): ThemeStyle {
  try {
    const style = localStorage.getItem(STYLE_KEY)
    return style === 'bubbly' || style === 'glass' ? style : 'journal'
  } catch {
    return 'journal'
  }
}
/** The style worn right now (<html data-theme-style>), for a render or an event; a change of style is made in
 * Settings, so whatever reads this draws afresh afterwards. */
export const themeStyleNow = (): ThemeStyle => (typeof document === 'undefined' ? 'journal' : ((document.documentElement?.dataset.themeStyle as ThemeStyle | undefined) ?? 'journal'))
export function applyThemeStyle(style: ThemeStyle): void {
  if (typeof document === 'undefined') return
  const { dataset } = document.documentElement
  if (style === 'bubbly' || style === 'glass') dataset.themeStyle = style
  else delete dataset.themeStyle
  syncShellChrome(dataset.theme === 'night' ? 'night' : 'day')
  syncThemeColor()
}
onPrefApplied(STYLE_KEY, () => applyThemeStyle(readThemeStyle()))
