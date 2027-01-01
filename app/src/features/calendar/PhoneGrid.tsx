import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { Checkbox, Chip } from '../../components/kit'
import { EmojiText } from '../../components/EmojiText'
import { Icon } from '../../components/Icon'
import { addDays, durationLabel, fromMin, toMin } from '../../components/pickerMath'
import { longPress, tick } from '../../lib/haptics'
import { playOnce, reducedMotionNow, useMotionEnabled } from '../../lib/motion'
import { EASE_OUT, markTicked, ownArrival, takeTicked } from './blockMotion'
import { flushSync } from 'react-dom'
import { useEscapeStack } from '../../lib/overlayStack'
import { uiZoom } from '../../lib/uiScale'
import { clockText, hourLabel, useHour24 } from '../../lib/clock'
import type { CalendarEvent } from '../../lib/types'
import { SETTLE_MS, armHold, lockAxis } from '../tasks/swipe'
import { cairoTimeKey } from './eventTime'
import { layoutOverlaps } from './overlapLayout'
import { allDayOn, bubbleText, columnLabel, DAY_MIN, dayBlocks, dayGap, dragSpan, edgeScrollSpeed, eventSpan, glideMs, glidePanes, glidePeek, glideTarget, minToPx, pxToMin, rangeText, SNAP_MIN, spanIso, type DragMode, type Span } from './phoneGridMath'
import { slotAt } from './slots'
import { canResizePhoneSpan, isSynced, repeatCheckName } from './blockMenuSpec'
import { gcalEditable } from './gcal'
import { RepeatGlyph } from './checkGlyphs'
import '../tasks/TaskRow.css' // the long-press bloom (.kf-press-bloom)
import { bandChipLabel, isMultiDaySpan, spanDays } from './daySpans'
import { appZone } from '../../lib/appZone'
import { laneSays, type LaneBlock } from '../sharing/Lane'
import { herVars } from '../sharing/parts'
import { sharedLookOf } from '../sharing/sharedEvents'
import { isPending, sharedLine } from '../sharing/sharedPure'
import '../sharing/sharing.css'

// ── The phone time grid (Calendar Phone.dc.html 7a–7n): 64px hours, blocks as fills (MK Week Strip
// look, radius 3), the MK Now line. Our own, not FullCalendar — the touch design needs a hold that
// lifts a block with a time bubble in the gutter, resize handles outside the block, a lift that stays
// until you tap elsewhere or press Back, a drag that scrolls the grid at its edges, and a day swipe
// where only the columns slide. ──

export interface BlockLook {
  /** Kind hue (CALENDAR.md §3): the fill, its edge and its ink ("Now" as drawn: the accent at 24% / 45%). */
  fill: string
  edge: string
  ink: string
  /** Today's block of the goal of the day: the gold edge and ✶ (goal A, Kai 2026-10-23). */
  goal?: boolean
  /** Task blocks draw the 18px checkbox, always (never on hover only). */
  check?: { done: boolean; toggle: () => void; /** The task's repeat rule: repeat B's chasing box (cal-blocks). */ repeat?: string | null }
  /** Replaces the time line — an overdue block's "Overdue · Replan" (Kai 2026-10-07). */
  note?: string
  /** A Time block's tasks (Time Slots, 0073) as rows under its title, and its "2 tasks · 45m of 2h" —
   * the desktop block's checklist: the box completes (with Undo), a tap opens the task. */
  slot?: { fill: string; over?: string | null; held: { id: string; title: string; done: boolean; minutes: number; toggle: () => void; open: () => void }[] }
  /** A subtask's own block (Subtasks C): its parent's title, "↳ parent" on the time line. */
  parent?: string
}

export interface PhoneGridHandle {
  /** Lift a block in place so either handle can be dragged. */
  lift(id: string): void
  /** Today: the now line to the middle of the grid. */
  centerNow(): void
  /** Scroll so `minute` sits `offset` px under the grid's top edge. */
  scrollToMinute(minute: number, offset: number): void
  /** Screen rect of a span in the visible columns (a sheet draws its slot or block over the scrim). */
  rectOf(day: string, start: number, end: number): { left: number; top: number; width: number; height: number } | null
  /** drag-fix: a tray chip held past the long press — the grid carries it under the finger from here, as a
   * slot's task (the same float, ghost, time bubble and edge scroll), and hands `onDrop` the quarter it's let
   * go on (null off the grid). */
  carry(c: Carry): void
  /** CAL6: the grid slides to `next` (the days a strip tap or Today shows) by the swipe's own settle — the new days in
   * from the side they're on — then `done` sets them. Reduced motion: `done` at once. */
  slideTo(dir: 1 | -1, next: string[], done: () => void): void
}

export interface Carry {
  id: string
  title: string
  minutes: number
  fill: string
  ink: string
  /** The chip, for where the finger took it. */
  el: HTMLElement
  pointerId: number
  x: number
  y: number
  onDrop: (at: { day: string; start: number } | null) => void
}

/** The pointer fields the gesture reads — a React event on the grid, or a window one while carrying a chip. */
type Pointer = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY' | 'timeStamp' | 'type'>

interface Lift {
  id: string
  orig: Span
  draft: Span
  /** What the finger is dragging; null = lifted and resting (finger up). */
  mode: DragMode | null
  resize?: boolean
}

/** slot-outline: a task held in a slot, lifted by a hold on its row (not the slot) and following the finger. */
interface HeldLift {
  taskId: string
  slotId: string
  title: string
  done: boolean
  minutes: number
  fill: string
  ink: string
  /** Where the finger took the row (client px) and the row's width, so it stays under the finger. */
  ox: number
  oy: number
  w: number
  x: number
  y: number
  /** The quarter under the finger; null off the grid (the strip): out of the slot. */
  at: { day: string; start: number } | null
}

interface Props {
  days: string[]
  /** The view's days (1 · 3 · 7): a swipe glides by days, a week's by weeks. */
  step: number
  today: string
  selectedDay: string
  markedDays: ReadonlySet<string>
  onPickDay: (day: string) => void
  now: Date
  nowCardRef?: RefObject<HTMLDivElement | null>
  events: CalendarEvent[]
  look: (e: CalendarEvent) => BlockLook
  pending: ReadonlySet<string>
  loading: boolean
  /** cal-scroll: a swipe settled `days` days on (− back). */
  onShift: (days: number) => void
  /** The day offset a swipe in progress is showing (0 when it's done): the header and the strip follow it. */
  onPeek?: (days: number) => void
  onTapSlot: (day: string, start: number) => void
  onTapBlock: (e: CalendarEvent) => void
  /** The block's ⋯ (and the menu key): menu B's sheet. */
  onHoldBlock?: (e: CalendarEvent) => void
  /** The "+N" chip on 4+ blocks at once: the blocks it stands for. */
  onTapMore: (hidden: CalendarEvent[]) => void
  onCommit: (e: CalendarEvent, from: Span, to: Span, mode: DragMode) => void
  /** slot-outline: a held task's row dragged out of its slot and let go — `at` the quarter under the
   * finger, null off the grid. */
  onDropHeld?: (taskId: string, at: { day: string; start: number } | null) => void
  /** Over the grid, not scrolling with it (the empty day). */
  overlay?: ReactNode
  /** Sharing: the thin Heather lane of the people whose day is on (features/sharing/Lane), a block each, hatched when only Busy. */
  lane?: readonly LaneBlock[]
  onLaneOpen?: (id: string, trigger: HTMLElement) => void
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)
// Kai 2026-10-07 (a 10-minute block was a clipped strip, its checkbox "[ ]", the handles over its
// text): every block draws at least one line of title (24px); under 25 minutes it's one compact line,
// title + time; from 56px the title wraps — as many 18px lines as fit over the time line, up to 3.
const MIN_BLOCK_PX = 24
const COMPACT_PX = minToPx(25)
const titleLines = (h: number) => Math.max(1, Math.min(3, Math.floor((h - 12 - 18) / 18)))
/** A lane block as the grid's own block shape, for dayBlocks (title '' = Busy). */
const laneEvent = (l: LaneBlock): CalendarEvent => ({ id: l.id, title: l.title ?? '', starts_at: l.starts_at, ends_at: l.ends_at, all_day: false, task_id: null, source: 'native', gcal_id: null, gcal_etag: null, busy: true, type: 'event', color: null, created_at: l.starts_at, updated_at: l.starts_at, ...({ lane: l.lane, name: l.name, herColor: l.color } as object) })
const same = (a: Span, b: Span) => a.day === b.day && a.start === b.start && a.end === b.end

export function PhoneDayButton({ day, today, selected, marked, onPick }: {
  day: string; today: string; selected: boolean; marked: boolean; onPick: (day: string) => void
}) {
  const date = new Date(`${day}T12:00:00Z`)
  return (
    <button
      type="button"
      className="pc-day"
      data-today={day === today || undefined}
      aria-current={selected ? 'date' : undefined}
      aria-label={date.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })}
      onClick={() => onPick(day)}
    >
      <span className="pc-day-l">{date.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'narrow' })}</span>
      <span className="pc-day-n">{Number(day.slice(8))}</span>
      <span className="pc-day-dot" data-on={marked || undefined} />
    </button>
  )
}

export const PhoneGrid = forwardRef<PhoneGridHandle, Props>(function PhoneGrid({ days, step, today, selectedDay, markedDays, onPickDay, now, nowCardRef, events, look, pending, loading, onShift, onPeek, onTapSlot, onTapBlock, onHoldBlock, onTapMore, onCommit, onDropHeld, overlay, lane, onLaneOpen }, ref) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const trackTopBeforeResize = useRef<number | null>(null)
  const [lift, setLift] = useState<Lift | null>(null)
  const liftRef = useRef(lift)
  // This press lifted the block (a long-press): its release without a move leaves it up, to move or stretch.
  const heldNow = useRef(false)
  // Where the finger really came down: a phone's browser moves a click near a button onto the button (missedCheck).
  const pressAt = useRef({ x: 0, y: 0 })
  liftRef.current = lift
  const [held, setHeld] = useState<HeldLift | null>(null)
  const heldRef = useRef(held)
  heldRef.current = held
  const floatRef = useRef<HTMLDivElement>(null)
  // drag-fix: a carried tray chip's drop, and the window listeners that follow its pointer (the chip keeps it).
  const carryRef = useRef<{ onDrop: Carry['onDrop']; off: () => void; el: HTMLElement } | null>(null)
  // Effects 2l's long-press bloom on a held task's row while the hold counts (SwipeRow's).
  const motionOn = useMotionEnabled()
  const [bloom, setBloom] = useState<{ id: string; x: number; y: number; n: number; out: boolean } | null>(null)
  const drain = () => setBloom((b) => (b && !b.out ? { ...b, out: true } : b))
  useEffect(() => {
    if (!bloom?.out) return
    const t = window.setTimeout(() => setBloom(null), 200)
    return () => window.clearTimeout(t)
  }, [bloom])
  // S10 (2026-10-22 audit: a swipe re-rendered all three panes on every move): the offset is a CSS variable
  // on the grid, written as the finger moves; React hears once, when a swipe starts (the neighbour panes
  // mount) and when it settles.
  const gridRef = useRef<HTMLDivElement>(null)
  const setSwipe = (x: number) => gridRef.current?.style.setProperty('--pc-swipe', `${x}px`)
  const [sliding, setSliding] = useState(false)
  const [settling, setSettling] = useState(false)
  // cal-scroll: the settle's length — a long fling glides further, so for longer (0: reduced motion, at once).
  const [settleMs, setSettleMs] = useState(200)
  const peekRef = useRef(0)
  const peek = (n: number) => {
    if (n === peekRef.current) return
    peekRef.current = n
    onPeek?.(n)
  }
  // CAL6: a slide asked for by a strip tap or Today — the pane on `dir`'s side shows `days` (not a swipe's next page).
  const [jump, setJump] = useState<{ dir: 1 | -1; days: string[] } | null>(null)
  // st0: the grid's scrollTop at the press, so a drag that scrolls the grid (its edges) still tracks the finger.
  // armed: the edges scroll — off for a chip carried in from the tray above until the finger is past the top edge's
  // band once (crossing it on the way in is no request to scroll).
  const g = useRef({ id: -1, kind: 'idle' as 'idle' | 'press' | 'swipe' | 'drag' | 'task', sx: 0, sy: 0, st0: 0, dx: 0, lastX: 0, lastY: 0, lastT: 0, v: 0, timer: 0, swallow: false, raf: 0, acc: 0, armed: true })
  /** The glide under way ends in `then` after `ms` — or at once, when `landing` is called first. */
  const landing = useRef<(() => void) | null>(null)
  const land = (then: () => void, ms: number) => {
    const end = () => {
      window.clearTimeout(timer)
      landing.current = null
      then()
      setSwipe(0)
      setSettling(false)
      setSliding(false)
    }
    const timer = window.setTimeout(end, ms)
    landing.current = end
  }
  const multi = days.length > 1
  const week = days.length === 7
  const h24 = useHour24() // the person's clock (lib/clock) for the gutter and the now tag
  const nowMin = toMin(cairoTimeKey(now))

  // Back (and Esc) puts a lifted block down before anything else closes.
  useEscapeStack(!!lift, () => setLift(null))
  useEffect(
    () => () => {
      window.clearTimeout(g.current.timer)
      cancelAnimationFrame(g.current.raf)
      carryRef.current?.off()
    },
    [],
  )

  // A block picked up by a hold began as a pan-y touch: only a non-passive touchmove can keep the page
  // from scrolling under the drag (touch-action is fixed at touchstart). A day swipe likewise.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const stop = (e: TouchEvent) => {
      if (g.current.kind === 'drag' || g.current.kind === 'swipe' || g.current.kind === 'task') e.preventDefault()
    }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])

  const centerNow = () => {
    const el = scrollRef.current
    if (el) el.scrollTop = minToPx(nowMin) - el.clientHeight / 2
  }
  useLayoutEffect(centerNow, []) // eslint-disable-line react-hooks/exhaustive-deps -- opening position only
  const restingResize = lift?.resize && lift.mode === null ? lift.id : null
  useLayoutEffect(() => {
    if (!restingResize) return
    const el = scrollRef.current
    const block = trackRef.current?.querySelector('.pc-block.is-lifted')
    const upper = block?.querySelector('.pc-handle.is-top')
    const lower = block?.querySelector('.pc-handle.is-bottom')
    if (!el || !block || !upper || !lower) return
    const priorTop = trackTopBeforeResize.current
    trackTopBeforeResize.current = null
    const trackTop = trackRef.current?.getBoundingClientRect().top
    // Keep the hours in place before accounting for the handles, even if we added room above 00:00.
    if (priorTop != null && trackTop != null) el.scrollTop += (trackTop - priorTop) / uiZoom()
    const reveal = () => {
      const grid = el.getBoundingClientRect()
      const card = nowCardRef?.current?.getBoundingClientRect()
      const bottom = card?.height ? Math.min(grid.bottom, card.top) : grid.bottom
      const topHandle = upper.getBoundingClientRect()
      const bottomHandle = lower.getBoundingClientRect()
      const min = bottomHandle.bottom - bottom
      const max = topHandle.top - grid.top
      // Scroll the shortest distance that fits both handles. If they can't fit, show the bottom one.
      const delta = Math.max(min, Math.min(0, min <= max ? max : bottomHandle.top - grid.top))
      el.scrollTop += delta / uiZoom()
    }
    const afterTilt = (e: Event) => {
      if ((e as TransitionEvent).propertyName === 'transform' && e.target === block) reveal()
    }
    const dismissOutside = (e: PointerEvent) => {
      if (e.isPrimary && e.button === 0 && e.target instanceof Node && !el.contains(e.target)) setLift(null)
    }
    reveal()
    block.addEventListener('transitionend', afterTilt)
    window.addEventListener('pointerdown', dismissOutside, true)
    return () => {
      block.removeEventListener('transitionend', afterTilt)
      window.removeEventListener('pointerdown', dismissOutside, true)
    }
  }, [restingResize, nowCardRef])
  useImperativeHandle(ref, () => ({
    centerNow,
    lift: (id) => {
      const event = events.find((e) => e.id === id)
      if (!event || !canResizePhoneSpan(event) || (isSynced(event) && !gcalEditable(event))) return
      const span = eventSpan(event)
      if (!days.includes(span.day)) return
      heldNow.current = false
      trackTopBeforeResize.current = trackRef.current?.getBoundingClientRect().top ?? null
      setLift({ id, orig: span, draft: span, mode: null, resize: true })
    },
    scrollToMinute: (minute, offset) => {
      if (scrollRef.current) scrollRef.current.scrollTop = minToPx(minute) - offset
    },
    rectOf: (day, start, end) => {
      const r = trackRef.current?.getBoundingClientRect()
      const i = days.indexOf(day)
      if (!r || i < 0) return null
      const w = r.width / days.length
      const pxPerMin = r.height / 1440
      return { left: r.left + i * w + (multi ? 2 : 4), top: r.top + start * pxPerMin, width: w - (multi ? 4 : 20), height: Math.max((MIN_BLOCK_PX * pxPerMin) / minToPx(1), (end - start) * pxPerMin) }
    },
    carry,
    slideTo: (dir, next, done) => {
      // Still gliding from the last tap or a swipe: land that now, then show these — the last tap wins.
      landing.current?.()
      const by = dayGap(days[0], next[0])
      if (settling || by === 0 || g.current.kind !== 'idle' || reducedMotionNow()) return done()
      // Days on screen that stay on screen move over; only the ones past the edge come in (never the same day twice).
      const near = Math.abs(by) < days.length
      flushSync(() => {
        setJump({ dir, days: near ? days.map((d) => addDays(d, dir * days.length)) : next })
        setSliding(true)
      })
      setSwipe(0)
      void gridRef.current?.offsetWidth
      flushSync(() => {
        setSettleMs(SETTLE_MS)
        setSettling(true)
      })
      setSwipe(-(near ? by / days.length : dir) * width())
      land(() => {
        done()
        setJump(null)
      }, SETTLE_MS)
    },
  }))

  function carry(c: Carry) {
    const s = g.current
    window.clearTimeout(s.timer)
    carryRef.current?.off()
    Object.assign(s, { id: c.pointerId, kind: 'task', sx: c.x, sy: c.y, st0: scrollRef.current?.scrollTop ?? 0, lastX: c.x, lastY: c.y, lastT: performance.now(), v: 0, swallow: false, armed: false })
    const r = c.el.getBoundingClientRect()
    heldRef.current = { taskId: c.id, slotId: '', title: c.title, done: false, minutes: c.minutes, fill: c.fill, ink: c.ink, ox: c.x - r.left, oy: c.y - r.top, w: r.width, x: c.x, y: c.y, at: heldAt(c.x, c.y, c.minutes) }
    setHeld(heldRef.current)
    // The chip keeps the pointer (a touch is captured by where it began), so its moves are heard on the window.
    const end = (e: PointerEvent) => {
      if (e.pointerId === c.pointerId) up(e)
    }
    const off = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      carryRef.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    carryRef.current = { onDrop: c.onDrop, off, el: c.el }
  }

  const width = () => (trackRef.current?.getBoundingClientRect().width ?? 326) / uiZoom()

  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary || settling) return
    const s = g.current
    const target = e.target as Element
    Object.assign(s, { id: e.pointerId, kind: 'idle', sx: e.clientX, sy: e.clientY, st0: scrollRef.current?.scrollTop ?? 0, dx: 0, lastX: e.clientX, lastY: e.clientY, lastT: e.timeStamp, v: 0, swallow: false, armed: true })
    window.clearTimeout(s.timer)
    const handle = target.closest<HTMLElement>('[data-pc-handle]')?.dataset.pcHandle as DragMode | undefined
    const blockEl = target.closest<HTMLElement>('.pc-block')
    const l = liftRef.current
    if (l && (handle || blockEl?.dataset.id === l.id)) {
      // The lifted block: its body moves, its handles resize — no second hold needed.
      s.kind = 'drag'
      s.swallow = true
      setLift({ ...l, draft: l.orig, mode: handle ?? 'move' })
      return
    }
    if (l) {
      setLift(null) // a tap anywhere else puts it down, and is only that
      s.swallow = true
      return
    }
    const ev = blockEl && events.find((x) => x.id === blockEl.dataset.id)
    if (!ev || (isSynced(ev) && !gcalEditable(ev))) return // a read-only Google event (B1) never lifts — a tap still opens it
    s.kind = 'press'
    // slot-outline: a hold on a task row inside a slot lifts THAT task; the slot's header or empty
    // area still lifts the slot.
    const rowEl = target.closest<HTMLElement>('[data-slot-task]')
    const lk = rowEl ? look(ev) : undefined
    const task = lk?.slot?.held.find((t) => t.id === rowEl?.dataset.slotTask)
    if (task && rowEl && motionOn) {
      const r = rowEl.getBoundingClientRect()
      setBloom({ id: task.id, x: (e.clientX - r.left) / uiZoom(), y: (e.clientY - r.top) / uiZoom(), n: e.timeStamp, out: false })
    }
    armHold(s, () => {
      // Held 400ms (--dur-longpress): the block lifts under the finger and follows it.
      longPress()
      if (task && rowEl && lk) {
        drain()
        const r = rowEl.getBoundingClientRect()
        s.kind = 'task'
        s.swallow = true
        heldRef.current = { taskId: task.id, slotId: ev.id, title: task.title, done: task.done, minutes: task.minutes, fill: lk.fill, ink: lk.ink, ox: s.sx - r.left, oy: s.sy - r.top, w: r.width, x: s.lastX, y: s.lastY, at: heldAt(s.lastX, s.lastY, task.minutes) }
        setHeld(heldRef.current)
        return
      }
      const span = eventSpan(ev)
      setLift({ id: ev.id, orig: span, draft: span, mode: 'move' })
      heldNow.current = true
      s.kind = 'drag'
      s.swallow = true
    })
  }

  function move(e: Pointer) {
    const s = g.current
    if (e.pointerId !== s.id) return
    const z = uiZoom()
    const dx = (e.clientX - s.sx) / z
    const dy = (e.clientY - s.sy) / z
    const dt = e.timeStamp - s.lastT
    if (dt > 0) s.v = (e.clientX - s.lastX) / z / dt
    s.lastX = e.clientX
    s.lastY = e.clientY
    s.lastT = e.timeStamp
    if (s.kind === 'drag' || s.kind === 'task') {
      if (s.kind === 'task') trackHeld()
      else track()
      if (!s.raf) {
        s.acc = 0
        s.raf = requestAnimationFrame((t) => edgeScroll(t, t - 16))
      }
      return
    }
    if (s.kind === 'idle' || s.kind === 'press') {
      const axis = lockAxis(dx, dy)
      if (!axis) return
      window.clearTimeout(s.timer) // moving is not holding
      drain()
      if (axis === 'y') {
        s.id = -1 // a scroll: the page keeps it
        return
      }
      s.kind = 'swipe'
      s.swallow = true
    }
    s.dx = dx
    if (!sliding) setSliding(true)
    setSwipe(dx)
    peek(glidePeek(dx, width(), days.length, step))
  }

  /** The lifted block follows the finger on the 15-min grid — through any scroll since the press. */
  function track() {
    const s = g.current
    const l = liftRef.current
    if (!l?.mode) return
    const z = uiZoom()
    const dy = (s.lastY - s.sy) / z + (scrollRef.current?.scrollTop ?? s.st0) - s.st0
    const cols = days.length
    const col = days.indexOf(l.orig.day)
    const dDay = cols > 1 && col >= 0 ? Math.max(-col, Math.min(cols - 1 - col, Math.round((s.lastX - s.sx) / z / (width() / cols)))) : 0
    const draft = dragSpan(l.orig, l.mode, pxToMin(dy), l.mode === 'move' ? dDay : 0)
    if (same(draft, l.draft)) return
    tick() // one tick per 15-minute step
    liftRef.current = { ...l, draft } // the next frame of an edge scroll reads it before React re-renders
    setLift(liftRef.current)
  }

  /** slot-outline: the quarter under the finger on the shown days, room left for the task's own
   * minutes — null off the grid (above it: the strip; below: the tab bar). */
  function heldAt(cx: number, cy: number, minutes: number): { day: string; start: number } | null {
    const sr = scrollRef.current?.getBoundingClientRect()
    const tr = trackRef.current?.getBoundingClientRect()
    if (!sr || !tr || cx < sr.left || cx > sr.right || cy < sr.top || cy > sr.bottom) return null
    const col = Math.max(0, Math.min(days.length - 1, Math.floor(((cx - tr.left) / tr.width) * days.length)))
    const min = Math.floor((((cy - tr.top) / tr.height) * DAY_MIN) / SNAP_MIN) * SNAP_MIN
    return { day: days[col], start: Math.max(0, Math.min(DAY_MIN - minutes, min)) }
  }

  /** The lifted task follows the finger (moved in place, no re-render) and ticks once per quarter. */
  function trackHeld() {
    const s = g.current
    const h = heldRef.current
    if (!h) return
    const el = floatRef.current
    const z = uiZoom()
    if (el) {
      el.style.translate = `${(s.lastX - h.ox) / z}px ${(s.lastY - h.oy) / z}px`
    }
    const at = heldAt(s.lastX, s.lastY, h.minutes)
    if (at?.day === h.at?.day && at?.start === h.at?.start) return
    if (at) tick()
    heldRef.current = { ...h, x: s.lastX, y: s.lastY, at }
    setHeld(heldRef.current)
  }

  /** While the finger sits within 48px of the grid's top or bottom edge, the grid scrolls under it
   * (faster the deeper, capped) and the block keeps tracking, stopping at the day's ends. */
  function edgeScroll(t: number, last: number) {
    const s = g.current
    const el = scrollRef.current
    const z = uiZoom()
    const r = el?.getBoundingClientRect()
    // A lifted task scrolls the grid only while the finger is over it: above it is the strip.
    const on = s.kind === 'drag' ? !!liftRef.current?.mode : s.kind === 'task' && !!r && s.lastY >= r.top && s.lastY <= r.bottom
    let v = el && r && on ? edgeScrollSpeed(s.lastY / z, r.top / z, r.bottom / z) : 0
    if (!s.armed) {
      if (on && !v) s.armed = true
      v = 0
    }
    if (!el || !v) {
      s.raf = 0
      return
    }
    s.acc += v * Math.min(t - last, 50) // whole pixels only: a fractional scrollTop can round away
    const px = Math.trunc(s.acc)
    s.acc -= px
    if (px) {
      // The browser stops at 00:00; 24:00 is ours to hold — a lifted block's handle hangs below the canvas.
      const limit = minToPx(DAY_MIN) - el.clientHeight
      el.scrollTop = Math.min(el.scrollTop + px, liftRef.current?.resize ? Math.max(limit, s.st0) : limit)
      if (s.kind === 'task') trackHeld()
      else track()
    }
    s.raf = requestAnimationFrame((next) => edgeScroll(next, t))
  }

  function up(e: Pointer) {
    const s = g.current
    window.clearTimeout(s.timer)
    drain()
    if (e.pointerId !== s.id) return
    s.id = -1
    const kind = s.kind
    s.kind = 'idle'
    if (kind === 'task') {
      const h = heldRef.current
      const carried = carryRef.current
      // CAL7: a chip carried in from the tray and let go off the grid (nothing happens), or a hold cancelled, glides back
      // to where it came from — the chip, or its row in the slot — instead of vanishing.
      if (h && (e.type === 'pointercancel' || (carried && !h.at))) glideBack(carried?.el ?? trackRef.current?.querySelector(`[data-slot-task="${CSS.escape(h.taskId)}"]`))
      carried?.off()
      heldRef.current = null
      setHeld(null)
      if (e.type !== 'pointercancel' && h) {
        if (carried) carried.onDrop(h.at)
        else onDropHeld?.(h.taskId, h.at)
      }
    } else if (kind === 'drag') {
      const l = liftRef.current
      if (!l) return
      const ev = events.find((x) => x.id === l.id)
      if (e.type !== 'pointercancel' && ev && l.mode && !same(l.draft, l.orig)) {
        onCommit(ev, l.orig, l.draft, l.mode)
        setLift(null)
      } else {
        // A hold let go in place leaves the block up with its handles and ⋯ (Kai 2027-01-01: a hold must not open
        // it); a tap on it, or anywhere else, puts it down. Cancelling never leaves a drag active.
        const releasedHandle = l.resize && (l.mode === 'top' || l.mode === 'bottom')
        setLift(e.type === 'pointercancel' || releasedHandle || (!heldNow.current && !l.resize) ? null : { ...l, draft: l.orig, mode: null })
      }
      heldNow.current = false
    } else if (kind === 'swipe') {
      // A finger that stopped before lifting (or a cancelled gesture) is not a fling.
      const v = e.type === 'pointercancel' || e.timeStamp - s.lastT > 100 ? 0 : s.v
      // cal-scroll: the fling carries on (its momentum) and settles on a day — a week in the week view.
      const w = width()
      const n = glideTarget(s.dx, v, w, days.length, step)
      const to = step >= 7 ? -(n / 7) * w : -n * (w / days.length)
      const ms = reducedMotionNow() ? 0 : glideMs(to - s.dx)
      peek(n)
      setSettleMs(ms)
      setSettling(true)
      setSwipe(to)
      land(() => {
        if (n) onShift(n)
        peek(0)
      }, ms)
    }
  }

  /** CAL7: the lifted task's float, copied where it is, eases onto `to` and fades (200 ms) as the real one goes. */
  function glideBack(to: Element | null | undefined) {
    const el = floatRef.current
    const grid = gridRef.current
    if (!el || !grid || !to || reducedMotionNow()) return
    const z = uiZoom()
    const r = to.getBoundingClientRect()
    const copy = el.cloneNode(true) as HTMLElement
    copy.removeAttribute('data-held-task')
    grid.appendChild(copy)
    copy.animate([{ translate: el.style.translate, opacity: 1 }, { translate: `${r.left / z}px ${r.top / z}px`, opacity: 0, transform: 'none' }], { duration: 200, easing: EASE_OUT, fill: 'forwards' })
    window.setTimeout(() => copy.remove(), 220)
  }

  // CAL6 + CAL10: blocks that arrive on the days shown wear the just-landed ring — only the person's own (a create, a
  // copy, a restore; Google sync and another device land quietly) — and blocks that leave fade where they were.
  const shown = useRef<{ key: string; ids: Set<string> } | null>(null)
  const dayKey = days.join()
  const idsNow = () => new Set(loading ? [] : days.flatMap((d) => dayBlocks(events, d).map((b) => b.event.id)))
  // Read while rendering: React takes a child's node out before any effect of this component runs.
  // ponytail: a DOM read in render — a render React throws away could fade a block that stays; a WeakSet keeps a
  // double render from fading one twice.
  const prevShown = shown.current
  if (prevShown && prevShown.key === dayKey && gridRef.current && !reducedMotionNow()) {
    const ids = idsNow()
    for (const id of prevShown.ids) {
      if (ids.has(id)) continue
      trackRef.current?.querySelectorAll<HTMLElement>(`.pc-pane .pc-block[data-id="${CSS.escape(id)}"]`).forEach((el) => {
        if (faded.has(el)) return
        faded.add(el)
        fadeOut(gridRef.current!, el)
      })
    }
  }
  useLayoutEffect(() => {
    const prev = shown.current
    const ids = idsNow()
    shown.current = { key: dayKey, ids }
    if (!prev || prev.key !== dayKey || !ownArrival()) return
    for (const id of ids) if (!prev.ids.has(id)) trackRef.current?.querySelectorAll<HTMLElement>(`.pc-block[data-id="${CSS.escape(id)}"]`).forEach((el) => playOnce(el, 'landed', 340))
  })

  /** A tap beside a check is a tap on its block (or its slot row): what opening it does, or null when the finger was on
   * the check — its box and a few px round it (the left and right of `.pc-check`'s hit area, PhoneCalendar.css). */
  function missedCheck(e: React.MouseEvent): (() => void) | null {
    const box = (e.target as Element).closest('.pc-check')?.firstElementChild?.getBoundingClientRect()
    if (!box || e.detail === 0) return null // the keyboard's click has no place
    const { x, y } = pressAt.current
    const z = uiZoom()
    if (x >= box.left - 10 * z && x <= box.right + 4 * z && y >= box.top - 8 * z && y <= box.bottom + 8 * z) return null
    const at = document.elementsFromPoint(x, y).find((el) => !el.closest('.pc-check') && el.closest('.pc-block'))
    const ev = events.find((v) => v.id === at?.closest<HTMLElement>('.pc-block')?.dataset.id)
    if (!ev) return () => {}
    const row = at?.closest<HTMLElement>('[data-slot-task]')?.dataset.slotTask
    return look(ev).slot?.held.find((t) => t.id === row)?.open ?? (() => onTapBlock(ev))
  }

  function tapGrid(e: React.MouseEvent) {
    if ((e.target as Element).closest('.pc-block, .pc-more')) return
    const r = trackRef.current?.getBoundingClientRect()
    if (!r) return
    const col = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left) / r.width) * days.length)))
    onTapSlot(days[col], Math.floor(((e.clientY - r.top) / r.height) * 1440))
  }

  const reach = glidePanes(step)
  const panes = jump ? [0, jump.dir] : sliding ? Array.from({ length: 2 * reach + 1 }, (_, i) => i - reach) : [0]
  const paneDays = (p: number) => (jump && p === jump.dir ? jump.days : p ? days.map((d) => addDays(d, p * step)) : days)
  // ds-ok: a transform transition (its length is the fling's, a template the check can't read)
  const glideStyle = { transform: sliding ? 'translateX(var(--pc-swipe, 0px))' : undefined, transition: settling ? `transform ${settleMs}ms ${jump ? 'var(--ease-standard)' : 'var(--ease-out)'}` : 'none' }
  const laneW = lane?.length ? 12 : 0 // her lane takes the column's left edge; blocks start after it
  const inset = multi ? { l: 2 + laneW, r: 2 } : { l: 4 + laneW, r: 16 }

  /** Calendar 3e "spans midnight": the open edge of a piece cut at 00:00 says where the block runs on. */
  const clock = (ms: number) => clockText(cairoTimeKey(new Date(ms)))
  // slot-outline: where a lifted task would land — another Time block takes it (ringed), empty time
  // gets its own block (a dashed ghost + the time bubble), its own slot nothing.
  const heldIso = held?.at ? spanIso({ day: held.at.day, start: held.at.start, end: held.at.start + held.minutes }).starts_at : null
  const heldInto = heldIso ? slotAt(events, heldIso) : undefined
  const heldGhost = held?.at && !heldInto ? held.at : null
  function block(ev: CalendarEvent, start: number, end: number, geo: { left: string; width: string; z?: number }, cut: { from: boolean; into: boolean } = { from: false, into: false }) {
    const lifted = lift?.id === ev.id ? lift : null
    const s = lifted ? lifted.draft : { start, end }
    const h = Math.max(MIN_BLOCK_PX, minToPx(s.end - s.start))
    const lk = look(ev)
    const shared = sharedLookOf(ev.id)
    const evStart = Date.parse(ev.starts_at)
    const evEnd = Date.parse(ev.ends_at)
    const t = now.getTime()
    const live = !lifted && evStart <= t && t < evEnd
    // "Ran over" (as the desktop's, "Now" as drawn): a task block not done whose end passed today — a terra
    // edge and its end time, never faded. One that ended before today is overdue (lk.note) instead.
    const ran = !lifted && !!lk.check && !lk.check.done && !lk.note && evEnd <= t
    const past = !lifted && evEnd <= t && !ran
    // Title, then time on its own line, from 56px — task blocks too since Kai 2026-10-07 ("Crypto —
    // heavy sessio…" on one line of a 1h30 block, the rest empty); under that, one row.
    const stacked = h >= 56
    const cutFrom = !lifted && cut.from
    const cutInto = !lifted && cut.into
    // An hour or more reads its range and length ("9:00–10:00 AM · 1h"), a slot holding tasks its start.
    const mins = s.end - s.start
    const span = lk.slot ? clockText(fromMin(s.start)) : `${rangeText(s.start, s.end)}${mins >= 60 ? ` · ${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}` : ''}`
    const clockLine = lk.note ?? (live ? `Now · ${durationLabel(Math.max(1, Math.ceil((evEnd - t) / 60_000)))} left` : ran ? `Ran over · ${clock(evEnd)}` : cutFrom || cutInto ? '' : span)
    const time = lk.parent ? `${clockLine ? `${clockLine} · ` : ''}↳ ${lk.parent}` : clockLine
    // room for the cut's own line under / over the title (a sliver keeps just its title)
    const cutRoom = h >= 48
    // A move into another column (3 days / week) slides the same node over, so the finger never loses it.
    const colShift = lifted ? days.indexOf(lifted.draft.day) - days.indexOf(lifted.orig.day) : 0
    const style = {
      top: minToPx(s.start),
      height: h,
      left: geo.left,
      width: geo.width,
      '--pc-fill': lk.fill,
      '--pc-edge': lk.edge,
      '--pc-ink': lk.ink,
      '--pc-shift': colShift ? `${(colShift * width()) / days.length}px` : undefined,
      // the lived share, washing in from the top ("Now" as drawn)
      '--pc-elapsed': live ? `${Math.round(((t - evStart) / (evEnd - evStart)) * 100)}%` : undefined,
      zIndex: lifted ? undefined : geo.z,
    } as CSSProperties
    return (
      <div
        key={ev.id}
        className={`pc-block${lifted ? ' is-lifted' : ''}${heldInto && heldInto.id === ev.id && held?.slotId !== ev.id ? ' is-drop' : ''}${past ? ' is-past' : ''}${live ? ' is-now' : ''}${ran ? ' is-ranover' : ''}${lk.goal ? ' is-goal' : ''}${geo.z && geo.z > 1 ? ' is-cascade' : ''}${lk.check?.done ? ' is-done' : ''}${h < COMPACT_PX ? ' is-compact' : ''}${lk.note ? ' is-noted' : ''}${cutFrom ? ' is-cut-from' : ''}${cutInto ? ' is-cut-into' : ''}${cutRoom && cutFrom ? ' has-cut-label' : ''}${shared ? ' is-shared' : ''}${shared && isPending(shared.state) ? ' is-shared-pending' : ''}${shared?.state === 'declined' ? ' is-shared-declined' : ''}`}
        data-id={ev.id}
        data-tour="calendar-block"
        style={{ ...style, '--pc-lines': lk.slot ? 1 : titleLines(h), ...(shared ? herVars(shared.color) : null) } as CSSProperties}
        tabIndex={0}
        aria-label={ev.title}
        onKeyDown={(e) => {
          if (e.currentTarget !== e.target) return
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTapBlock(ev) }
          if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && onHoldBlock) { e.preventDefault(); onHoldBlock(ev) }
        }}
        onClick={() => onTapBlock(ev)}
      >
        <div className={`pc-block-body${stacked ? ' is-stacked' : ''}`} style={{ height: stacked ? undefined : Math.min(32, h) }}>
          <div className="pc-block-content">
            {lk.check && (
              <span className="pc-check" onClick={(e) => e.stopPropagation()}>
                {lk.check.repeat ? (
                  // Repeat B (cal-blocks): the box outline is two chasing arrows; ticking completes this occurrence.
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={lk.check.done}
                    aria-label={repeatCheckName(lk.check.done, lk.check.repeat)}
                    className="pc-rep"
                    // CAL4: a tick made here turns the arrows half round, then the tick pops (once, as it paints)
                    ref={(el) => {
                      if (el && lk.check?.done && ev.task_id && takeTicked(ev.task_id)) playOnce(el, 'tick', 700)
                    }}
                    onClick={() => {
                      if (!lk.check?.done && ev.task_id) markTicked(ev.task_id)
                      lk.check?.toggle()
                    }}
                  >
                    <RepeatGlyph done={lk.check.done} />
                  </button>
                ) : (
                  <Checkbox subtask size={18} checked={lk.check.done} onChange={lk.check.toggle} label={ev.title} />
                )}
              </span>
            )}
            <span className="pc-name" dir="auto">
              {lk.goal && <span className="pc-star" aria-label="Goal of the day: ">✶ </span>}
              {shared && <span className="sh-face" title={sharedLine(shared.state, shared.name)} aria-label={sharedLine(shared.state, shared.name)}>{shared.name.trim()[0]?.toUpperCase()}</span>}
              <EmojiText text={ev.title} />
            </span>
            {(!multi || stacked) && time && (
              <span className="pc-time">
                {/* C10: one occurrence of a repeating event */}
                {ev.recurrence_rule && <Icon name="repeat" size={11} label="Repeats" style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 4 }} />}
                {time}
              </span>
            )}
            {onHoldBlock && (lifted ? lifted.mode === null && !lifted.resize : h >= 44) && (
              <button type="button" className="pc-block-menu" aria-label={`More for ${ev.title}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); setLift(null); onHoldBlock(ev) }}>
                <Icon name="dots" size={16} />
              </button>
            )}
            {pending.has(ev.id) && <span className="pc-pending" role="img" aria-label="Pending sync" />}
            {/* Time Slots (0073): the rows clip with the body. A hold on a row lifts its task (slot-outline),
                and its place stays dashed while it's out; the box stops its own press, as the block's does. */}
            {lk.slot && stacked && !lifted && (
              <div className="pc-slot">
                <span className="pc-time pc-slot-fill">
                  {lk.slot.fill}
                  {lk.slot.over && <> · <span className="pc-slot-over">{lk.slot.over}</span></>}
                </span>
                {lk.slot.held.map((t) => (
                  <div
                    key={t.id}
                    className={`pc-slot-row${t.done ? ' is-done' : ''}${held?.taskId === t.id ? ' is-gone' : ''}`}
                    data-slot-task={t.id}
                    onClick={(e) => {
                      e.stopPropagation()
                      t.open()
                    }}
                  >
                    <span className="pc-check" onClick={(e) => e.stopPropagation()}>
                      <Checkbox subtask size={18} checked={t.done} onChange={t.toggle} label={t.title} />
                    </span>
                    <span className="pc-name"><EmojiText text={t.title} /></span>
                    {bloom?.id === t.id && (
                      <span className="kf-press-bloom-clip" data-out={bloom.out || undefined} aria-hidden="true">
                        <span key={bloom.n} className="kf-press-bloom" style={{ left: bloom.x, top: bloom.y }} />
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        {cutRoom && cutFrom && <span className="pc-cut is-from" aria-hidden>⌃ from {clock(evStart)}</span>}
        {cutRoom && cutInto && <span className="pc-cut is-into" aria-hidden>⌄ {clock(evEnd)}</span>}
        {lifted && (
          <>
            <span className="pc-handle is-top" data-pc-handle="top" aria-hidden><i /></span>
            <span className="pc-handle is-bottom" data-pc-handle="bottom" aria-hidden><i /></span>
          </>
        )}
      </div>
    )
  }

  function column(day: string, live: boolean) {
    if (loading) {
      return (
        <div key={day} className="pc-col">
          {live && [[780, 840, 100], [900, 930, 76], [1080, 1140, 88]].map(([a, b, w]) => (
            <span key={a} className="pc-skel" style={{ top: minToPx(a), height: minToPx(b - a), left: inset.l, width: `calc(${w}% - ${inset.l + inset.r}px)` }} />
          ))}
        </div>
      )
    }
    const blocks = dayBlocks(events, day)
    const laneBlocks = lane?.length ? dayBlocks(lane.filter((l) => !l.all_day).map(laneEvent), day) : []
    const ov = layoutOverlaps(blocks.map((b) => ({ id: b.event.id, start: b.start, end: b.end })), lift?.id)
    const full = `(100% - ${inset.l + inset.r}px)`
    return (
      <div key={day} className="pc-col">
        {live && lift && lift.orig.day === day && (
          <span className="pc-ghost" style={{ top: minToPx(lift.orig.start), height: minToPx(lift.orig.end - lift.orig.start), left: inset.l, right: inset.r }} />
        )}
        {live && held && heldGhost?.day === day && (
          <span className="pc-ghost is-held" style={{ top: minToPx(heldGhost.start), height: minToPx(held.minutes), left: inset.l, right: inset.r }} />
        )}
        {laneBlocks.map((b) => (
          <button
            key={b.event.id}
            type="button"
            className={`pc-lane${b.event.title === '' ? ' is-busy' : ''}`}
            style={{ top: minToPx(b.start), height: minToPx(b.end - b.start), left: 2, '--lane': (b.event as unknown as LaneBlock).lane, ...herVars((b.event as unknown as { herColor: string }).herColor) } as CSSProperties}
            aria-label={laneSays({ name: (b.event as unknown as LaneBlock).name, title: b.event.title || null, starts_at: b.event.starts_at, ends_at: b.event.ends_at }, appZone())}
            onClick={(e) => { e.stopPropagation(); onLaneOpen?.(b.event.id, e.currentTarget) }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        ))}
        {blocks.map((b) => {
          const slot = ov.get(b.event.id)
          if (slot?.kind === 'hidden') return null // 4+ at once: under the topmost's "+N" chip
          // Overlap B · cascade (Kai 2026-10-23, as the desktop's): each later block steps 22% right over the one
          // under it and keeps the rest of the width, stacked higher; the earlier ones peek out on the left.
          const lane = slot?.kind === 'pair' || slot?.kind === 'stack' ? slot.lane : 0
          const geo = slot ? { left: `calc(${inset.l}px + ${full} * ${0.22 * lane})`, width: `calc(${full} * ${1 - 0.22 * lane})`, z: lane + 1 } : { left: `${inset.l}px`, width: `calc${full}` }
          return block(b.event, b.start, b.end, geo, b)
        })}
        {/* At most three drawn at once; the rest collapse into "+N" at the top-right of the stack. */}
        {blocks.map((b) => {
          const slot = ov.get(b.event.id)
          if (slot?.kind !== 'stack' || !slot.hidden.length || lift?.id === b.event.id) return null
          const hidden = slot.hidden.map((id) => events.find((x) => x.id === id)).filter((x) => x !== undefined)
          return (
            <span key={`more-${b.event.id}`} className="pc-more" style={{ top: minToPx(b.start) + 2, right: inset.r + 2 }}>
              <Chip tone="bordered" style={{ height: 'var(--sp-6)', padding: '0 var(--sp-2)', background: 'var(--paper-parchment)' }} onClick={() => onTapMore(hidden)}>
                +{hidden.length}
              </Chip>
            </span>
          )
        })}
      </div>
    )
  }

  const showNow = days.includes(today)
  // All-day events (the grid draws none): one chip row over the hours, only when the shown days hold one.
  const allDay = allDayOn(events, days)
  const zone = appZone()
  const bubble = lift && (lift.mode ?? 'move')
  // At the ends of the hours, give the outside handles room to scroll clear of the grid edges.
  const edgeRoom = 'calc(var(--touch-min) + 32px)'
  const resizeRoom = lift?.resize ? {
    marginTop: minToPx(lift.orig.start) < 80 ? edgeRoom : undefined,
    marginBottom: minToPx(DAY_MIN - lift.orig.end) < 80 ? edgeRoom : undefined,
  } : undefined
  return (
    <div className="pc-grid" ref={gridRef}>
      {multi && (
        <div className={`pc-colhead${week ? ' is-week' : ''}`} role={week ? 'group' : undefined} aria-label={week ? 'Week' : undefined}>
          <div className="pc-colhead-track">
            {panes.map((p) => {
              const headingDays = paneDays(p)
              return (
                <div key={p} className={`pc-colhead-pane${p === 0 ? ' is-center' : ''}`} style={{ left: `${p * 100}%`, ...glideStyle }}
                  inert={week && (settling || !headingDays.includes(selectedDay))}>
                  {headingDays.map((d) => week ? (
                    <PhoneDayButton key={d} day={d} today={today} selected={d === selectedDay} marked={markedDays.has(d)} onPick={onPickDay} />
                  ) : (
                    <span key={d} className={d === today ? 'is-today' : undefined}>{columnLabel(d, false)}</span>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {allDay.length > 0 && (
        <div className="pc-allday">
          {allDay.map((e) => {
            // Calendar 3e: a multi-day span's chip reads « / » where it runs past the days shown.
            const span = isMultiDaySpan(e, zone) ? spanDays(e, zone) : null
            const cls = `pc-allday-chip${span && span.first < days[0] ? ' is-from' : ''}${span && span.last > days[days.length - 1] ? ' is-into' : ''}`
            return (
              <button key={e.id} type="button" dir="auto" className={cls} style={{ '--pc-fill': look(e).fill } as CSSProperties} onClick={() => onTapBlock(e)}
                // Same menu as a timed block's hold (Replan for an overdue task): Android's long press, right-click, the menu key.
                onContextMenu={onHoldBlock && ((ev) => { ev.preventDefault(); onHoldBlock(e) })}
                onKeyDown={onHoldBlock && ((ev) => { if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) { ev.preventDefault(); onHoldBlock(e) } })}>
                <EmojiText text={span ? bandChipLabel(e, days, zone, clock) : e.title} />
              </button>
            )
          })}
        </div>
      )}
      <div
        ref={scrollRef}
        className="pc-scroll"
        // The ⋯ stops its own pointerdown, so the "swallow the next click" flag left by a swipe is cleared
        // here, in the capture phase, before anything else sees the press.
        onPointerDownCapture={(e) => {
          g.current.swallow = false
          pressAt.current = { x: e.clientX, y: e.clientY }
          if (restingResize && e.isPrimary && e.button === 0 && !(e.target as Element).closest('.pc-block.is-lifted')) {
            // A checkbox or slot row can stop the press before it reaches the grid's down handler.
            setLift(null)
            g.current.swallow = true
            e.stopPropagation()
          }
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()} // a long press on Android also fires contextmenu; the hold lifts
        onClickCapture={(e) => {
          const open = g.current.swallow ? () => {} : missedCheck(e)
          if (!open) return
          g.current.swallow = false
          e.preventDefault()
          e.stopPropagation()
          open()
        }}
      >
        <div className="pc-canvas" style={resizeRoom} onClick={tapGrid}>
          {HOURS.map((h) => (
            <div key={h} className="pc-hour" style={{ top: h * 64 }}>
              <span>{h ? hourLabel(h, h24) : ''}</span>
              <i />
            </div>
          ))}
          {/* The track stays put (it clips the slide to the columns); the panes move. */}
          <div ref={trackRef} className={`pc-track${sliding ? ' is-sliding' : ''}`}>
            {panes.map((p) => {
              const pdays = paneDays(p)
              return (
                <div key={p} className={`pc-pane${multi ? ' is-multi' : ''}${week ? ' is-week' : ''}`} style={{ left: `${p * 100}%`, ...glideStyle }}>
                  {pdays.map((d) => column(d, p === 0))}
                  {pdays.includes(today) && <span className="pc-nowline" style={{ top: minToPx(nowMin) }} />}
                </div>
              )
            })}
          </div>
          {showNow && !sliding && (
            <>
              <span className="pc-nowtag" style={{ top: minToPx(nowMin) }}>{clockText(cairoTimeKey(now), h24)}</span>
              <span className="pc-nowdot" style={{ top: minToPx(nowMin) }} />
            </>
          )}
          {lift && bubble && (
            <span className="pc-bubble" style={{ top: minToPx(bubble === 'bottom' ? lift.draft.end : lift.draft.start) }}>{bubbleText(lift.draft, bubble)}</span>
          )}
          {held && heldGhost && <span className="pc-bubble" style={{ top: minToPx(heldGhost.start) }}>{rangeText(heldGhost.start, heldGhost.start + held.minutes)}</span>}
        </div>
      </div>
      {overlay}
      {/* slot-outline: the lifted task, fixed under the finger wherever it goes (over the strip too). */}
      {held && (
        <div
          ref={floatRef}
          className="pc-held-task"
          data-held-task={held.taskId}
          style={{ translate: `${(held.x - held.ox) / uiZoom()}px ${(held.y - held.oy) / uiZoom()}px`, width: held.w / uiZoom(), '--pc-fill': held.fill, '--pc-ink': held.ink } as CSSProperties}
          aria-hidden
        >
          <span className="pc-check">
            <Checkbox subtask size={18} checked={held.done} label={held.title} />
          </span>
          <span className="pc-name"><EmojiText text={held.title} /></span>
        </div>
      )}
    </div>
  )
})

const faded = new WeakSet<HTMLElement>()

/** CAL6: a block that left fades where it was — a copy, fixed over the grid (as the lifted task's float), 120 ms. */
function fadeOut(grid: HTMLElement, el: HTMLElement): void {
  const r = el.getBoundingClientRect()
  if (!r.width || !r.height) return
  const z = uiZoom()
  const copy = el.cloneNode(true) as HTMLElement
  copy.removeAttribute('data-id')
  copy.classList.add('pc-leaving')
  Object.assign(copy.style, { position: 'fixed', left: '0px', top: '0px', translate: `${r.left / z}px ${r.top / z}px`, width: `${r.width / z}px`, height: `${r.height / z}px`, margin: '0', zIndex: '4', pointerEvents: 'none' })
  grid.appendChild(copy)
  window.setTimeout(() => copy.remove(), 160)
}
