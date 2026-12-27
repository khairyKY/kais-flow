import { useLayoutEffect, useRef, useState } from 'react'
import { useMotionEnabled } from '../lib/motion'
import { isNativeShell } from '../lib/platform'
import { useUiScale } from '../lib/uiScale'
import { captionButtonRect } from './winBarGeometry'
import './winBar.css'

interface WinBarUpdate {
  maximized?: boolean
  hover?: boolean
  pressed?: boolean
  refresh?: boolean
}

type CaptionWindow = Window & {
  __TAURI_INTERNALS__?: {
    metadata?: { currentWindow: { label: string } }
    invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>
  }
  __kfWinbar?: (update: WinBarUpdate) => void
}

const MARKS = {
  minimize: ['M2 8.6C5 7.6 9 8.8 14 7.7'],
  maximize: ['M3.4 3.6C6 3 10 3.2 12.8 3.3c.4 3 .2 6.3 0 9.3-3 .4-6.4.3-9.4 0C3 9.5 3.1 6.3 3.7 3'],
  restore: [
    'M2.7 5.8c2.6-.4 5-.3 7.6-.1.3 2.4.2 5 0 7.5-2.5.3-5 .2-7.5 0-.3-2.5-.3-5 .1-7.8',
    'M5.7 3c2.6-.4 5-.3 7.6-.1.3 2.4.2 5 0 7.5',
  ],
  close: ['M3.3 3.2C6 6.2 9 9.5 12.9 12.7', 'M12.6 3.1C9.7 5.7 6.3 9.4 3.2 12.9'],
}

function Mark({ kind }: { kind: keyof typeof MARKS }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {MARKS[kind].map((d) => <path key={d} d={d} pathLength={1} />)}
    </svg>
  )
}

export function WinBar() {
  const shell = (window as CaptionWindow).__TAURI_INTERNALS__
  if (shell?.metadata?.currentWindow?.label === 'main' && /\bWindows\b/i.test(navigator.userAgent)) {
    return <CaptionBar shell={shell} />
  }
  if (import.meta.env.DEV && !isNativeShell() && new URLSearchParams(location.search).get('winbar') === '1') {
    return <CaptionBar />
  }
  return null
}

function CaptionBar({ shell }: { shell?: CaptionWindow['__TAURI_INTERNALS__'] }) {
  const maxButton = useRef<HTMLButtonElement>(null)
  const motionOn = useMotionEnabled()
  const [maximized, setMaximized] = useState(false)
  const [nativeHover, setNativeHover] = useState(false)
  const [nativePress, setNativePress] = useState(false)

  useLayoutEffect(() => {
    const button = maxButton.current
    if (!shell || !button) return
    const host = window as CaptionWindow
    let frame = 0
    let dpr: MediaQueryList
    let active = true
    let receivedState = false

    const scheduleRect = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = captionButtonRect(button.getBoundingClientRect(), window.devicePixelRatio)
        void shell.invoke('win_max_rect', { rect }).catch(() => {})
      })
    }

    function watchDpr() {
      dpr?.removeEventListener('change', watchDpr)
      dpr = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      dpr.addEventListener('change', watchDpr)
      scheduleRect()
    }

    host.__kfWinbar = ({ maximized, hover, pressed, refresh }) => {
      if (maximized !== undefined) {
        receivedState = true
        setMaximized(maximized)
      }
      if (hover !== undefined) setNativeHover(hover)
      if (pressed !== undefined) setNativePress(pressed)
      if (refresh || maximized !== undefined) scheduleRect()
    }

    void shell.invoke<boolean>('win_state').then((state) => {
      if (active && !receivedState) setMaximized(state)
    }).catch(() => {})
    const observer = new ResizeObserver(scheduleRect)
    observer.observe(button)
    observer.observe(button.closest('.kf-winbar')!) // a page scrollbar narrows the bar and moves the button
    window.addEventListener('resize', scheduleRect)
    const unsubscribeZoom = useUiScale.subscribe(scheduleRect)
    watchDpr()

    return () => {
      active = false
      delete host.__kfWinbar
      observer.disconnect()
      window.removeEventListener('resize', scheduleRect)
      unsubscribeZoom()
      dpr.removeEventListener('change', watchDpr)
      cancelAnimationFrame(frame)
      void shell.invoke('win_max_rect', { rect: null }).catch(() => {})
    }
  }, [shell])

  const send = (cmd: string) => { void shell?.invoke(cmd).catch(() => {}) }
  const toggleMaximize = () => {
    if (shell) send('win_toggle_maximize')
    else setMaximized((value) => !value)
  }
  const maxLabel = maximized ? 'Restore' : 'Maximize'

  return (
    <div className="kf-winbar" data-motion={motionOn}>
      <div
        className="kf-winbar-drag"
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.button !== 0 || (e.detail !== 1 && e.detail !== 2)) return
          e.preventDefault()
          e.stopPropagation()
          if (e.detail === 2) toggleMaximize()
          else send('win_drag')
        }}
      />
      <div className="kf-winbar-buttons" role="group" aria-label="Window controls" onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}>
        <button type="button" tabIndex={-1} aria-label="Minimize" title="Minimize" onClick={() => send('win_minimize')}>
          <Mark kind="minimize" />
        </button>
        <button type="button" tabIndex={-1} ref={maxButton} aria-label={maxLabel} title={maxLabel}
          data-native-hover={nativeHover} data-native-press={nativePress} onClick={toggleMaximize}>
          <Mark kind={maximized ? 'restore' : 'maximize'} />
        </button>
        <button type="button" tabIndex={-1} className="kf-winbar-close" aria-label="Close" title="Close" onClick={() => send('win_close')}>
          <Mark kind="close" />
        </button>
      </div>
    </div>
  )
}
