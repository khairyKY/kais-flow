import { useCallback, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import type { IconName } from '../../components/icons/kf'
import { uiZoom } from '../../lib/uiScale'
import { armHold, lockAxis, pastCommit, REST_X, settleSwipe, SETTLE_MS, type Axis } from './swipe'
import './TaskRow.css'
import { longPress, tick } from '../../lib/haptics'
import { useMotionEnabled } from '../../lib/motion'
import type { RowHold } from './rowLift'

// ── The task-row gesture layer (DS-CHANGELOG §3 "Swipe row" + "Selection mode", Flow Audit §4):
// swipe right reveals Tomorrow · Plan · Project and, past --swipe-commit, commits Tomorrow;
// swipe left reveals Delete and, past the line, sends the task to Trash; hold 400ms selects.
// Touch only — a mouse never swipes (J-1/J-9); desktop has right-click and ⋯ for the same actions.
// Tasks' TaskRow and Today's Top 3 / goal card / Up next rows all wrap their content in this. ──


export interface SwipeActions {
  /** Without it there is no right swipe (Paper capture's results rows only drop, to the left). */
  tomorrow?: () => void
  /** Without these two the right swipe is Tomorrow alone: past the line commits, short of it springs back. */
  pickDate?: (at: { x: number; y: number }) => void
  project?: (at: { x: number; y: number }) => void
  /** Without it there is no left swipe (Shut down's Sweep: nothing on that screen deletes). */
  delete?: () => void
  /** The left action's word — "Delete" unless the row says otherwise ("Drop"). */
  deleteLabel?: string
  /** The left action's glyph — the bin unless the row says otherwise (the Inbox's Dismiss). */
  deleteIcon?: IconName
  /** The right action's word and glyph — Tomorrow unless the row says otherwise (the Inbox's
   * Dismissed rows: swipe right = Restore, Inbox.dc.html 2b). */
  tomorrowLabel?: string
  tomorrowIcon?: IconName
}

// One row open at a time: opening (or starting to drag) a row closes the last one.
let closeOpenRow: (() => void) | null = null

interface SwipeRowProps extends HTMLAttributes<HTMLDivElement> {
  /** Omit for a row that doesn't swipe (done rows). */
  actions?: SwipeActions
  /** "Mon 09:00" — shown once a right swipe passes the commit line. */
  tomorrowHint: string
  /** Hold 400ms (touch): enter selection mode with this row selected. Told where the finger took the row, for a hold that lifts it (./rowLift). */
  onLongPress?: (hold: RowHold) => void
  /** Phone selection mode: no swipes, and every tap on the row toggles it (onSelectTap). */
  selecting?: boolean
  onSelectTap?: () => void
  /** The moving layer — the row as drawn. */
  contentClassName?: string
  contentStyle?: CSSProperties
  /** Menus and sheets: rendered after the row so their events never feed the gesture or open the row. */
  overlay?: ReactNode
}

export function SwipeRow({ actions, tomorrowHint, onLongPress, selecting, onSelectTap, contentClassName, contentStyle, overlay, children, className, onContextMenuCapture, ...rest }: SwipeRowProps) {
  const [x, setX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const g = useRef({ id: -1, sx: 0, sy: 0, x0: 0, cur: 0, axis: null as Axis | null, lastX: 0, lastT: 0, v: 0, width: 360, past: false, timer: 0, swallow: false, touch: false })
  const close = useCallback(() => setX(0), [])
  // Effects 2l — the long-press bloom: while a hold counts, a sage bloom fills under the finger and
  // the row gives a little; the hold selects as it completes, and letting go early drains it away.
  const motionOn = useMotionEnabled()
  const [bloom, setBloom] = useState<{ x: number; y: number; n: number; out: boolean } | null>(null)
  // Nothing may redraw while a tap could still be a tap: drawn from the press, the bloom held the finger's release back
  // until the tap read as a hold (a tap on ⋯ selected the row). It starts halfway to the lift.
  const bloomIn = useRef(0)
  useEffect(() => () => window.clearTimeout(bloomIn.current), [])
  const drain = () => {
    window.clearTimeout(bloomIn.current)
    setBloom((b) => (b && !b.out ? { ...b, out: true } : b))
  }
  useEffect(() => {
    if (!bloom?.out) return
    const t = window.setTimeout(() => setBloom(null), 200)
    return () => window.clearTimeout(t)
  }, [bloom])

  const open = x !== 0
  useEffect(() => {
    if (!open) return
    if (closeOpenRow && closeOpenRow !== close) closeOpenRow()
    closeOpenRow = close
    return () => {
      if (closeOpenRow === close) closeOpenRow = null
    }
  }, [open, close])
  useEffect(() => () => window.clearTimeout(g.current.timer), [])

  const swipes = !!actions && !selecting

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const s = g.current
    s.touch = e.pointerType === 'touch'
    s.swallow = false
    if (!s.touch || !e.isPrimary) return
    Object.assign(s, { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: x, cur: x, axis: null, lastX: e.clientX, lastT: e.timeStamp, v: 0, past: false })
    s.width = (rowRef.current?.getBoundingClientRect().width ?? 360 * uiZoom()) / uiZoom()
    window.clearTimeout(s.timer)
    if (onLongPress) {
      if (motionOn) {
        const r = e.currentTarget.getBoundingClientRect()
        const at = { x: (e.clientX - r.left) / uiZoom(), y: (e.clientY - r.top) / uiZoom(), n: e.timeStamp, out: false }
        window.clearTimeout(bloomIn.current)
        bloomIn.current = window.setTimeout(() => setBloom(at), 200)
      }
      armHold(s, () => {
        const hold = { pointerId: s.id, x: s.sx, y: s.sy, el: rowRef.current! }
        s.id = -1
        s.swallow = true // the hold was the action; its release is not a tap
        longPress()
        onLongPress(hold)
        drain()
      })
    }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const s = g.current
    if (e.pointerId !== s.id) return
    // Pointer coordinates are zoomed px; the row is laid out in CSS px (lib/uiScale uiZoom).
    const z = uiZoom()
    const dx = (e.clientX - s.sx) / z
    if (!s.axis) {
      s.axis = lockAxis(dx, (e.clientY - s.sy) / z)
      if (!s.axis) return
      window.clearTimeout(s.timer) // moving is not holding
      drain()
      if (s.axis === 'y' || !swipes) {
        s.id = -1 // a scroll: the page keeps it
        return
      }
      e.currentTarget.setPointerCapture?.(e.pointerId)
      setDragging(true)
    }
    const dt = e.timeStamp - s.lastT
    if (dt > 0) s.v = (e.clientX - s.lastX) / z / dt
    s.lastX = e.clientX
    s.lastT = e.timeStamp
    s.cur = Math.max(actions?.delete ? -s.width : 0, Math.min(actions?.tomorrow ? s.width : 0, s.x0 + dx))
    const past = pastCommit(s.cur, s.width)
    if (past && !s.past) tick() // one tick as the line is crossed, not on the way back
    s.past = past
    setX(s.cur)
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const s = g.current
    window.clearTimeout(s.timer)
    drain()
    if (e.pointerId !== s.id) return
    s.id = -1
    if (s.axis !== 'x') return
    s.swallow = true // a drag's release is not a tap
    setDragging(false)
    // A finger that stopped before lifting (or a cancelled gesture) is not a flick.
    const v = e.type === 'pointercancel' || e.timeStamp - s.lastT > 100 ? 0 : s.v
    const end = settleSwipe(s.cur, v, s.width)
    if (end === 'tomorrow' || end === 'delete') {
      // The row flies off, then the action runs: Tomorrow puts it back (the list re-sorts it),
      // Delete leaves it gone while the row collapses (tasks/api deleteTask).
      setX(end === 'tomorrow' ? s.width : -s.width)
      window.setTimeout(() => {
        // T7: flown off, the row is marked, so its exit — Delete's own, or the still copy a "leaves
        // this list" write plays (lib/motion) — only folds its height: one exit, not a second slide.
        const el = rowRef.current
        if (el) el.dataset.flown = ''
        if (end === 'tomorrow') {
          actions?.tomorrow?.()
          // A row the list keeps (Tomorrow on All) springs back, as it always did.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              if (!el?.isConnected) return
              delete el.dataset.flown
              setX(0)
            }),
          )
        } else actions?.delete?.()
      }, SETTLE_MS)
    } else setX(end === 'open-right' && !actions?.pickDate ? 0 : REST_X[end])
  }

  const at = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.bottom }
  }
  const act = (icon: IconName, label: string, run: (el: HTMLElement) => void) => (
    <button
      type="button"
      className="kf-swipe-act"
      onClick={(e) => {
        e.stopPropagation() // the row's own click opens the task
        run(e.currentTarget)
        close()
      }}
    >
      <Icon name={icon} size={24} />
      <span>{label}</span>
    </button>
  )
  const past = pastCommit(x, g.current.width)

  // `overlay` sits after the row, not in it: a menu portals to <body>, but React events still bubble
  // through the component tree, and a menu click reaching the row would also open the task.
  return (
    <>
    <div
      ref={rowRef}
      className={`kf-swipe${className ? ` ${className}` : ''}`}
      data-swiping={dragging || undefined}
      // A long press on Android also fires contextmenu; the hold selects, so the menu must not open.
      onContextMenuCapture={(e) => {
        if (g.current.touch) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
        onContextMenuCapture?.(e)
      }}
      {...rest}
    >
      {x > 0 && actions?.tomorrow && (
        <div className="kf-swipe-bg is-right">
          {past ? (
            <div className="kf-swipe-commit">
              <Icon name={actions.tomorrowIcon ?? 'tomorrow'} size={24} />
              <span className="kf-swipe-commit-label">{actions.tomorrowLabel ?? 'Tomorrow'}</span>
              <span className="kf-swipe-hint">{tomorrowHint}</span>
            </div>
          ) : (
            <>
              {act(actions.tomorrowIcon ?? 'tomorrow', actions.tomorrowLabel ?? 'Tomorrow', () => actions.tomorrow?.())}
              {/* Kai 2026-10-07: the Plan list (every date option), not just the calendar. */}
              {actions.pickDate && act('pickdate', 'Plan', (el) => actions.pickDate?.(at(el)))}
              {/* Opens "Move to…" (a project, an area or a domain), so it reads Move like the bulk bar. */}
              {actions.project && act('project', 'Move', (el) => actions.project?.(at(el)))}
            </>
          )}
        </div>
      )}
      {x < 0 && actions && (
        <div className="kf-swipe-bg is-left">
          <button type="button" className="kf-swipe-act is-delete" onClick={(e) => { e.stopPropagation(); actions.delete?.() }}>
            <Icon name={actions.deleteIcon ?? 'delete'} size={24} />
            <span>{actions.deleteLabel ?? 'Delete'}</span>
          </button>
        </div>
      )}
      <div
        className={`kf-swipe-fg${contentClassName ? ` ${contentClassName}` : ''}`}
        data-moved={open || undefined}
        data-pressing={(bloom && !bloom.out) || undefined}
        style={{
          ...contentStyle,
          transform: open ? `translateX(${x}px) ${contentStyle?.transform ?? ''}` : contentStyle?.transform,
          transition: dragging ? 'none' : `transform var(--dur-swipe-settle) var(--ease-standard)`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(e) => {
          const s = g.current
          if (s.swallow) {
            s.swallow = false
          } else if (selecting && onSelectTap) {
            onSelectTap()
          } else if (open) {
            close() // a tap on an open row closes it, never opens the task underneath
          } else return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        {children}
        {bloom && (
          <span className="kf-press-bloom-clip" data-out={bloom.out || undefined} aria-hidden="true">
            <span key={bloom.n} className="kf-press-bloom" style={{ left: bloom.x, top: bloom.y }} />
          </span>
        )}
      </div>
    </div>
    {overlay}
    </>
  )
}

/** ⋯ on every task row — 48 hit on a phone. Opens the row's TaskMenu at the button. */
export function RowMenuButton({ title, onOpen }: { title: string; onOpen: (at: { x: number; y: number }) => void }) {
  return (
    <button
      type="button"
      className="kf-row-more"
      aria-label={`More actions for "${title}"`}
      aria-haspopup="menu"
      onClick={(e) => {
        e.stopPropagation()
        const r = e.currentTarget.getBoundingClientRect()
        onOpen({ x: r.left, y: r.bottom })
      }}
    >
      <Icon name="dots" size={24} />
    </button>
  )
}

/** Selection mode's circle (24 in a 48 hit) — replaces the checkbox while a phone is selecting.
 * The row itself toggles on tap (SwipeRow onSelectTap), so this only draws the state. */
export function SelectCircle({ on, title }: { on: boolean; title: string }) {
  return (
    <span className="kf-select-circle" role="checkbox" aria-checked={on} aria-label={`Select "${title}"`} data-on={on || undefined}>
      <span className="kf-select-dot">{on && <Icon name="check" size={16} strokeWidth={2.2} />}</span>
    </span>
  )
}
