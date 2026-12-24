import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ActionSheet } from '../../components/ActionSheet'
import { Popover } from '../../components/DatePicker'
import { Icon } from '../../components/Icon'
import { Button } from '../../components/kit'
import { addDays, daysWithItems } from '../../components/pickerMath'
import { EmptyState, OfflineChip } from '../../components/States'
import { cairoDateKey } from '../../lib/dateShortcuts'
import { useOutboxMarks } from '../../lib/outbox'
import { useOnline } from '../../lib/useOnline'
import type { CalendarEvent, InboxItem, Task } from '../../lib/types'
import { longPress } from '../../lib/haptics'
import { armHold } from '../tasks/swipe'
import { dropOnGrid } from './gridDrop'
import { useDomains } from '../domains/api'
import { useProjects } from '../projects/api'
import { completeTaskWithUndo, uncompleteTask, useTasks } from '../tasks/api'
import { useOpenTask } from '../tasks/openTask'
import { formatDuration } from '../tasks/taskDisplay'
import { useMinuteNow } from '../today/useMinuteNow'
import { goalIdOf } from '../today/top3Order'
import { legacyGoalId } from '../today/goalStore'
import { cachedStarEvents } from '../today/api'
import { blockHue, KIND_HUE } from './blockHue'
import { LaneChips, useLanes } from '../sharing/Lane'
import { PartnerBlockDetails, type PartnerBlockAnchor } from '../sharing/PartnerBlockDetails'
import { taskBlockTitle } from './taskBlockTitle'
import type { QuickCreateKind } from './QuickCreate'
import { outOfSlotWithUndo, putInSlotWithUndo, scheduleTaskWithUndo, useCalendarEvents, useCalendarRows } from './api'
import { completeBlockTask, moveSpan } from './scoped'
import { findBlock } from './series'
import { heldDrop, slotFill, slotOver, slotTasks } from './slots'
import { cairoToIso, timeRange } from './eventTime'
import { blockLastDay, railBuckets, railMinutes, scheduledToday } from './replan'
import { NowCard, useNowReserve } from './NowCard'
import { fileToCalendar, inboxMinutes, inboxTitle, usePendingInboxItems } from '../inbox/api'
import { addMonths, allDayOn, dayBlocks, dayGap, eventSpan, glidePanes, monthTitle, rangeText, spanIso, tapStart, viewStep, viewTitle, visibleDays, weekdayRange, weekPage, type DragMode, type PhoneView, type Span } from './phoneGridMath'
import { PhoneMonth } from './PhoneMonth'
import { readViewOptions } from './ViewOptionsPopover'
import { usePrefsVersion } from '../../lib/prefs'
import { SMART_LISTS } from './railDrop'
import { filterByScope, type RailScope, type RailScopeKind } from '../tasks/grouping'
import { useAreas } from '../areas/api'
import { placeName } from '../tasks/move'
import { PhoneDayButton, PhoneGrid, type BlockLook, type Carry, type PhoneGridHandle } from './PhoneGrid'
import { BlockSheet, QuickCreateSheet, ScheduleSheet } from './PhoneSheets'
import type { BlockMenuMode } from './blockMenuSpec'
import './phoneCalendar.css'
import { useLinkedEvent } from './linkedEvent'
import { useCalendarDefaultView } from '../../lib/settings'

const MorningRitual = lazy(() => import('../rituals/MorningRitual').then((m) => ({ default: m.MorningRitual })))

// ── Calendar on a phone (< 768px) — design-export/Calendar Phone.dc.html 7a–7n + SCREENS-2026-09-28-
// sheets §Calendar (phone). Header (title = view switch · Today), the MK Week Strip, the unscheduled
// strip, then our own touch grid (PhoneGrid). Desktop keeps CalendarPage's FullCalendar layout. ──

type Sheet =
  | { k: 'view' }
  | { k: 'create'; day: string; start: number; kind?: QuickCreateKind }
  | { k: 'block'; id: string; start: string; mode?: BlockMenuMode }
  | { k: 'more'; ids: string[] }
  /** 7g: a task from the rail strip — or, `replan`, an overdue block tapped on the grid. */
  | { k: 'schedule'; id: string; replan?: boolean }
  | { k: 'file'; id: string }
  | { k: 'plan' }
  /** The Lists segment's list picker: the smart lists and the project / area / domain kinds, then one of those. */
  | { k: 'scope'; kind?: Exclude<RailScopeKind, 'smart'> }

type Seg = 'overdue' | 'today' | 'scheduled' | 'inbox' | 'lists'
const SEG_LABEL: Record<Seg, string> = { overdue: 'Overdue', today: 'Today', scheduled: 'Scheduled', inbox: 'Inbox', lists: 'Lists' }

// How far under the grid's top a block or slot lands when its sheet opens (7c, 7d).
const SHEET_LEAD = 32

const VIEWS: { v: PhoneView; label: string }[] = [
  { v: 'day', label: 'Day' },
  { v: '3day', label: '3 days' },
  { v: 'week', label: 'Week' },
  // Phone parity: the desktop's Month.
  { v: 'month', label: 'Month' },
]

export function PhoneCalendar() {
  usePrefsVersion() // the view options are read as it draws: redraw when another device changes them
  // Repeating events (migration 0061): `events` = the year around today (the strip's planning, the
  // Schedule sheet's free slots); `gridEvents` = what the week strip and the grid show (below).
  const { data: events = [], isPending: eventsPending } = useCalendarEvents()
  const { data: rows = [] } = useCalendarRows()
  const { data: tasks = [], isPending: tasksPending } = useTasks()
  const { data: projects = [] } = useProjects()
  const { data: domains = [] } = useDomains()
  const { data: areas = [] } = useAreas()
  const online = useOnline()
  const marks = useOutboxMarks('calendar_events')
  const now = useMinuteNow()
  const today = cairoDateKey(now)
  const [view, setView] = useState<PhoneView>('day')
  // /calendar?view=day (Today's Day bar, phone-today): today's own column, whatever the default view.
  const [askedDay] = useState(() => new URLSearchParams(location.search).get('view') === 'day')
  // Settings → the calendar's default view (synced): applied once when settings load, then the
  // title's Day / 3 days / Week switch is the reader's own — same pattern as the desktop calendar.
  const defaultView = useCalendarDefaultView('day')
  const [openedOnDefault, setOpenedOnDefault] = useState(false)
  if (defaultView && !openedOnDefault) {
    setOpenedOnDefault(true)
    if (defaultView !== view && !askedDay) setView(defaultView)
  }
  // /calendar?date=YYYY-MM-DD (a day tapped on the week widgets) opens on that day.
  const [anchor, setAnchor] = useState(() => new URLSearchParams(location.search).get('date')?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? today)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [laneAnchor, setLaneAnchor] = useState<PartnerBlockAnchor | null>(null)
  const gridRef = useRef<PhoneGridHandle>(null)
  // /calendar?event=<id> (a search hit, Kai 2026-10-06): its day, its sheet, the block in view.
  const linked = useLinkedEvent(rows)
  if (linked.open) {
    setAnchor(cairoDateKey(new Date(linked.open.starts_at)))
    setSheet({ k: 'block', id: linked.open.id, start: linked.open.starts_at })
  }
  const linkedMin = linked.event && !linked.event.all_day ? eventSpan(linked.event).start : null
  useEffect(() => {
    if (linkedMin != null) gridRef.current?.scrollToMinute(linkedMin, SHEET_LEAD)
  }, [linkedMin])
  const openTask = useOpenTask()

  // A page left open past midnight: if it was showing today, it follows the new day.
  const [seenToday, setSeenToday] = useState(today)
  if (seenToday !== today) {
    setSeenToday(today)
    if (anchor === seenToday) setAnchor(today)
  }

  const mondayFirst = readViewOptions().weekStartsMon
  const days = visibleDays(view, anchor, today, mondayFirst)
  // cal-scroll: while a swipe glides, the title and the strip follow the day it's showing (its offset in days).
  const [peek, setPeek] = useState(0)
  const seen = peek ? addDays(anchor, peek) : anchor
  const seenDays = peek ? visibleDays(view, seen, today, mondayFirst) : days
  const strip = weekPage(seen, today)
  // The days on screen and the strip's week, a day either side (a block over midnight) — and, cal-scroll, as far as a
  // swipe can glide (its neighbour screens are drawn while it moves: never a blank one).
  const reach = view === 'month' ? 0 : glidePanes(viewStep(view)) * viewStep(view)
  const shown = [...weekPage(anchor, today), ...days].sort()
  const gridFrom = cairoToIso(addDays(shown[0], -1 - reach), '00:00')
  const gridTo = cairoToIso(addDays(shown[shown.length - 1], 2 + reach), '00:00')
  const gridRange = useMemo(() => ({ start: new Date(gridFrom), end: new Date(gridTo) }), [gridFrom, gridTo])
  const { data: storedGridEvents } = useCalendarEvents(gridRange)
  // Sharing: the thin Heather lane of the people whose day is on, over the days drawn.
  const lanes = useLanes(gridRange, 'phone')
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const gridEvents = useMemo(() => (storedGridEvents ?? []).map((event) => {
    const title = taskBlockTitle(event, event.task_id ? taskById.get(event.task_id) : undefined)
    return title === event.title ? event : { ...event, title }
  }), [storedGridEvents, taskById])
  // Kai 2026-10-07: the strip is the desktop rail's Overdue · Today · Inbox, one segment at a time
  // (the first with anything in it, until one is picked); a chip opens the 7g sheet.
  const { data: inbox = [], isPending: inboxPending } = usePendingInboxItems()
  const buckets = useMemo(() => railBuckets(tasks, events, now), [tasks, events, today]) // eslint-disable-line react-hooks/exhaustive-deps
  // Phone parity: the rail's Lists (any smart list, project, area or domain), minus what Overdue and
  // Today already hold — the desktop rail's section, as a fourth segment.
  const [scope, setScope] = useState<RailScope>({ kind: 'smart', id: 'week' })
  const inRail = new Set([...buckets.overdue, ...buckets.today].map((r) => r.task.id))
  const listTasks = filterByScope(tasks, scope).filter((t) => !t.scheduled_start && !inRail.has(t.id))
  const scopeName =
    scope.kind === 'smart'
      ? SMART_LISTS.find((l) => l.value === scope.id)?.label
      : placeName({ project_id: scope.kind === 'project' ? scope.id : null, area_id: scope.kind === 'area' ? scope.id : null, domain_id: scope.kind === 'domain' ? scope.id : null }, projects, areas, domains)
  // cal-wave item 18 (the desktop rail's rule): Scheduled = today's tasks already on the calendar; a segment
  // with nothing in it steps aside (Lists stays on a scope the person picked).
  const scheduled = useMemo(() => scheduledToday(tasks, events, now), [tasks, events, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const counts: Record<Seg, number> = { overdue: buckets.overdue.length, today: buckets.today.length, scheduled: scheduled.length, inbox: inbox.length, lists: listTasks.length }
  const keepLists = !(scope.kind === 'smart' && scope.id === 'week')
  const segs = (['overdue', 'today', 'scheduled', 'inbox', 'lists'] as const).filter((k) => counts[k] > 0 || (k === 'lists' && keepLists))
  const [segPick, setSegPick] = useState<Seg | null>(null)
  const seg: Seg | undefined = segPick && segs.includes(segPick) ? segPick : segs[0]
  const planButton = useRef<HTMLButtonElement>(null)
  const planMenuId = useId()
  const [planAt, setPlanAt] = useState<{ x: number; y: number } | null>(null)
  const planSeg = tasksPending ? undefined : seg
  if (!planSeg && planAt) setPlanAt(null)
  const marked = useMemo(() => daysWithItems(tasks, gridEvents), [tasks, gridEvents])

  // Goal A (Kai 2026-10-23): the first of today's Top 3 (today/top3Order) — its block on today wears the gold edge.
  const goalTaskId = useMemo(() => goalIdOf(tasks, legacyGoalId(), cachedStarEvents()), [tasks, today]) // eslint-disable-line react-hooks/exhaustive-deps
  // CALENDAR.md §3, first match wins: a colour set on the block · a task's project hue (its own, else
  // its domain's) · a meeting (a plain event) blossom · any other task or block lavender. S10: worked out
  // once per block while the data holds (a swipe drew every block of three panes on every move).
  const look = useMemo(() => {
    const cache = new WeakMap<CalendarEvent, BlockLook>()
    return (e: CalendarEvent): BlockLook => {
      let v = cache.get(e)
      if (!v) {
        v = lookOf(e)
        cache.set(e, v)
      }
      return v
    }
  }, [tasks, taskById, projects, domains, today, goalTaskId]) // eslint-disable-line react-hooks/exhaustive-deps
  function lookOf(e: CalendarEvent): BlockLook {
    const task = e.task_id ? taskById.get(e.task_id) : undefined
    const project = task?.project_id ? projects.find((p) => p.id === task.project_id) : undefined
    const hue = e.color ?? project?.color ?? (project && domains.find((d) => d.id === project.domain_id)?.color) ?? null
    // cal-looks ("Now" as drawn, as the desktop's): the accent at 24% for the fill, 45% for the edge, its text tone
    // for the time and the check — a swatch is its token (./blockHue), so Night Garden redraws it.
    const hueOf = hue ? blockHue(hue) : e.type === 'event' && !e.task_id ? KIND_HUE.event : KIND_HUE.task
    const tone = { fill: `color-mix(in srgb, ${hueOf.c} var(--blk-fill), transparent)`, edge: `color-mix(in srgb, ${hueOf.c} 45%, transparent)`, ink: hueOf.ink }
    const done = task?.status === 'done'
    // Time Slots (0073): a Time block draws the tasks this occurrence holds, as the desktop's does.
    const held = e.type === 'time_block' ? slotTasks(e, tasks) : []
    const slot = held.length
      ? {
          fill: slotFill(e, held),
          over: slotOver(e, held),
          held: held.map((t) => {
            const isDone = t.status === 'done'
            return { id: t.id, title: t.title, done: isDone, minutes: t.duration_min || 30, toggle: () => (isDone ? uncompleteTask(t) : completeTaskWithUndo(t)), open: () => openTask(t.id) }
          }),
        }
      : undefined
    // Subtasks C: a subtask's own block says whose it is.
    const parent = task?.parent_task_id ? taskById.get(task.parent_task_id)?.title : undefined
    const goal = !!task && task.id === goalTaskId && !e.all_day && cairoDateKey(new Date(e.starts_at)) === today
    // cal-clicks: a repeating task's round asks This one / Following / All before it's ticked.
    return { ...tone, check: task && { done, repeat: task.recurrence_rule, toggle: () => (done ? uncompleteTask(task) : void completeBlockTask(task, e.id)) }, note: overdueBlock(e) ? 'Overdue' : undefined, slot, parent, goal }
  }

  /** A task block that ended before today, not done — it reads "Overdue · Replan" and a tap replans it. */
  function overdueBlock(e: CalendarEvent): boolean {
    const task = e.task_id ? taskById.get(e.task_id) : undefined
    return task?.status === 'todo' && blockLastDay(e) < today
  }

  /** The 7g sheet placed it: the block (moved or new) is where the grid shows, in view above. */
  function placed(startsAt: string) {
    const day = cairoDateKey(new Date(startsAt))
    if (!days.includes(day)) setAnchor(day)
    gridRef.current?.scrollToMinute(eventSpan({ starts_at: startsAt, ends_at: startsAt }).start, SHEET_LEAD)
  }

  /** A drop, a resize or the event sheet's Time: one write, one toast with Undo (7m). */
  function commit(e: CalendarEvent, from: Span, to: Span, mode: DragMode) {
    // Moved from its sheet (Time): keep it in view above the sheet, at its new time.
    if (sheet?.k === 'block' && sheet.id === e.id) gridRef.current?.scrollToMinute(to.start, SHEET_LEAD)
    // cal-clicks: a repeat (or a repeating task's round) asks which occurrences; Cancel leaves it where it was.
    void moveSpan(e, from, to, mode)
  }

  /** slot-outline: a held task's row dragged out of its slot (the desktop's rules, slots.heldDrop): off
   * the grid (the strip) → out of the slot; another Time block → into it; empty time → its own block. */
  function dropHeld(taskId: string, at: { day: string; start: number } | null) {
    const task = taskById.get(taskId)
    if (!task) return
    const drop = heldDrop(task, at && spanIso({ ...at, end: at.start }).starts_at, gridEvents)
    if (drop.kind === 'out') outOfSlotWithUndo(task)
    else if (drop.kind === 'into') putInSlotWithUndo(task, drop.slot)
    else if (drop.kind === 'block') scheduleTaskWithUndo(task, drop.starts_at, drop.ends_at)
  }

  // drag-fix (Kai 2026-10-26: "drag a task to schedule isn't working" — on the phone, where the tray's chips
  // only opened their sheet): a hold on a chip (the long press, 400ms) lifts it, the grid carries it under the
  // finger (PhoneGrid.carry) and lets it go on the quarter there — the desktop's drop (./gridDrop: into a Time
  // block, else a block of its length; a capture is filed). A tap still opens the sheet; a sideways move before
  // the hold still scrolls the tray; let go off the grid, nothing happens.
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null)
  const carried = useRef(false) // a carry's release is no tap
  // Only a non-passive touchmove, there from the touch's start, keeps the tray from scrolling under a carry.
  const unsRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const stop = (e: TouchEvent) => {
      if (carried.current) e.preventDefault()
    }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])
  const letGo = () => {
    window.clearTimeout(press.current?.timer)
    press.current = null
  }
  function holdable(what: { task?: Task; item?: InboxItem; minutes: number }) {
    const { task, item, minutes } = what
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        carried.current = false
        if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
        letGo()
        const el = e.currentTarget
        const p = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, timer: 0 }
        armHold(p, () => {
          press.current = null
          longPress()
          carried.current = true
          const c: Carry = {
            id: task?.id ?? item!.id, title: task?.title ?? inboxTitle(item!), minutes, el, pointerId: p.pointerId, x: p.x, y: p.y,
            fill: `color-mix(in srgb, ${KIND_HUE.task.c} var(--blk-fill), transparent)`, ink: KIND_HUE.task.ink,
            onDrop: (at) => {
              if (!at) return
              const t = task && (taskById.get(task.id) ?? task)
              dropOnGrid({ task: t, item }, spanIso({ ...at, end: at.start }).starts_at, minutes, gridEvents)
            },
          }
          gridRef.current?.carry(c)
        })
        press.current = p
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const p = press.current
        if (!p || e.pointerId !== p.pointerId) return
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) letGo() // moving is not holding (the tray scrolls)
      },
      onPointerUp: letGo,
      onPointerCancel: letGo,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(), // Android's long press also fires contextmenu
    }
  }
  const rowHold = (r: { task: Task; block: CalendarEvent | null }) => holdable({ task: r.task, minutes: railMinutes(r) })

  /** A task opens as itself — the Task sheet over the calendar (Kai 2026-10-03, one tap less); a plain
   * event (or a block whose task isn't here) opens the event sheet (7d). The block stays in view above. */
  function tapBlock(e: CalendarEvent) {
    if (!e.all_day) gridRef.current?.scrollToMinute(eventSpan(e).start, SHEET_LEAD)
    if (e.task_id && taskById.has(e.task_id)) openTask(e.task_id)
    else setSheet({ k: 'block', id: e.id, start: e.starts_at })
  }

  /** cal-clicks: a long-press (released without moving) opens menu B's sheet — the tray, Duplicate, Work with
   * AI ›, Copy link, Delete (a task block's Complete / Open task / Unschedule too). The block goes back in place. */
  function holdBlock(e: CalendarEvent) {
    setSheet({ k: 'block', id: e.id, start: e.starts_at, mode: 'menu' })
  }

  const slotRect = (day: string, start: number, end: number) => gridRef.current?.rectOf(day, start, end) ?? null

  /** CAL6: a strip tap or Today shows its days by the swipe's settle — the grid slides them in from their side — not
   * a cut; the selected-day pill fades across (phoneCalendar.css). Month view has no grid to slide. */
  function goTo(day: string, then?: () => void) {
    const next = visibleDays(view, day, today, mondayFirst)
    const set = () => {
      setAnchor(day)
      setPeek(0)
      then?.()
    }
    if (view === 'month' || !gridRef.current) return set()
    setPeek(dayGap(anchor, day)) // the strip and the title answer the tap at once; the grid follows
    gridRef.current.slideTo(day > anchor ? 1 : -1, next, set)
  }

  function goToday() {
    goTo(today, () => gridRef.current?.centerNow())
  }

  // findBlock: an edit from the sheet can re-anchor a repeat under it (series.ts).
  const block = sheet?.k === 'block' ? findBlock(gridEvents, sheet.id, sheet.start) : undefined
  if (sheet?.k === 'block' && !block) setSheet(null) // its block went (another device): don't reopen if it comes back
  const scheduling = sheet?.k === 'schedule' ? taskById.get(sheet.id) : undefined
  const filing = sheet?.k === 'file' ? inbox.find((i) => i.id === sheet.id) : undefined
  const emptyDay = view === 'day' && !eventsPending && dayBlocks(gridEvents, anchor).length === 0 && allDayOn(gridEvents, days).length === 0

  const nowOn = readViewOptions().nowCard && view !== 'month'
  const nowRef = useRef<HTMLDivElement>(null)
  useNowReserve(nowRef, nowOn)

  return (
    <div className={`pc cal-shell${nowOn ? ' has-now' : ''}`}>
      <header className="pc-head">
        <h1 className="pc-h1">
          <button type="button" className="pc-title" aria-haspopup="dialog" aria-expanded={sheet?.k === 'view'} onClick={() => setSheet({ k: 'view' })}>
            <span>{view === 'month' ? monthTitle(anchor) : viewTitle(seenDays)}</span>
            <Icon name="chevdown" size={20} className="pc-chev" />
          </button>
        </h1>
        <LaneChips compact />
        <Button variant="ghost" onClick={goToday}>Today</Button>
      </header>
      {!online && (
        <div className="pc-offline">
          <OfflineChip />
        </div>
      )}

      {/* Week uses the same date buttons as column headings. */}
      {(view === 'day' || view === '3day') && (
      <div className="pc-week" role="group" aria-label="Week">
        {strip.map((d) => (
          <PhoneDayButton key={d} day={d} today={today} selected={d === seen} marked={marked.has(d)} onPick={goTo} />
        ))}
      </div>
      )}

      <div className="pc-plan">
        {planSeg && (
          <button
            ref={planButton}
            type="button"
            className="pc-plan-trigger"
            aria-haspopup="menu"
            aria-expanded={!!planAt}
            aria-controls={planAt ? planMenuId : undefined}
            aria-label={`To plan: ${SEG_LABEL[planSeg]}, ${counts[planSeg]} ${counts[planSeg] === 1 ? 'task' : 'tasks'}`}
            onClick={(e) => {
              const button = e.currentTarget
              button.focus({ preventScroll: true })
              const { left, bottom } = button.getBoundingClientRect()
              setPlanAt(planAt ? null : { x: left, y: bottom })
            }}
          >
            <span className="pc-plan-pill">
              {SEG_LABEL[planSeg]} {counts[planSeg]}
              <Icon name="chevdown" size={12} />
            </span>
          </button>
        )}
        {planAt && planSeg && (
          <Popover title="To plan" position={planAt} trigger={planButton} focusKey={planSeg} onClose={() => setPlanAt(null)}>
            <div
              id={planMenuId}
              className="pc-plan-menu"
              role="menu"
              aria-label="To plan"
              onKeyDown={(e) => {
                if (e.key === 'Tab') { e.preventDefault(); setPlanAt(null); return }
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
                const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
                const i = rows.indexOf(e.target as HTMLButtonElement)
                const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
                e.preventDefault()
                rows[next]?.focus()
              }}
            >
              {segs.map((k) => (
                <button key={k} type="button" role="menuitemradio" aria-checked={k === seg} tabIndex={-1} data-day={k}
                  onClick={() => { setSegPick(k); setPlanAt(null) }}>
                  <span>{SEG_LABEL[k]}</span>
                  {k === seg && <Icon name="check" size={14} />}
                  <span className="pc-plan-count">{counts[k]}</span>
                </button>
              ))}
            </div>
          </Popover>
        )}
        {!tasksPending && !inboxPending && !seg ? <div className="pc-none">Nothing to plan</div> : (
          <div
            key={seg === 'lists' ? `${scope.kind}:${scope.id}` : seg}
            ref={unsRef}
            className="pc-uns"
            data-seg={seg}
            onClickCapture={(e) => {
              if (!carried.current) return
              carried.current = false
              e.preventDefault()
              e.stopPropagation()
            }}
          >
            {tasksPending || (inboxPending && !seg)
              ? [0, 1].map((i) => <span key={i} className="pc-chip is-skel" />)
              : seg === 'lists'
                ? [
                    <button key="scope" type="button" className="pc-chip" aria-haspopup="dialog" onClick={() => setSheet({ k: 'scope' })}>
                      <span className="pc-chip-t">{scopeName ?? 'Lists'}</span>
                      <Icon name="chevdown" size={16} />
                    </button>,
                    ...listTasks.map((t) => (
                      <button key={t.id} type="button" className="pc-chip" {...rowHold({ task: t, block: null })} aria-expanded={scheduling?.id === t.id} onClick={() => setSheet({ k: 'schedule', id: t.id })}>
                        <span className="pc-chip-t">{t.title}</span>
                        {t.duration_min != null && <span className="pc-chip-d">{formatDuration(t.duration_min)}</span>}
                      </button>
                    )),
                  ]
              : seg === 'scheduled'
                ? scheduled.map((r) => (
                    <button key={r.task.id} type="button" className="pc-chip" {...rowHold(r)} onClick={() => r.block && tapBlock(r.block)}>
                      <span className="pc-chip-t">{r.task.title}</span>
                      {r.block && <span className="pc-chip-d">{timeRange(new Date(r.block.starts_at), new Date(r.block.ends_at))}</span>}
                    </button>
                  ))
              : seg === 'inbox'
                ? inbox.map((item) => (
                    <button key={item.id} type="button" className="pc-chip" {...holdable({ item, minutes: inboxMinutes(item) })} aria-expanded={filing?.id === item.id} onClick={() => setSheet({ k: 'file', id: item.id })}>
                      <span className="pc-chip-t">{inboxTitle(item)}</span>
                    </button>
                  ))
                : !seg ? null : buckets[seg].map((r) => (
                    <button key={r.task.id} type="button" className="pc-chip" {...rowHold(r)} aria-expanded={scheduling?.id === r.task.id} onClick={() => setSheet({ k: 'schedule', id: r.task.id })}>
                      <span className="pc-chip-t">{r.task.title}</span>
                      {r.late > 0 ? <span className="pc-chip-d is-late">{r.late}d</span> : r.task.duration_min != null && <span className="pc-chip-d">{formatDuration(r.task.duration_min)}</span>}
                    </button>
                  ))}
            {!tasksPending && seg && counts[seg] === 0 && <span className="pc-uns-label">{seg === 'overdue' ? 'Nothing overdue' : seg === 'today' ? 'Nothing left without a time' : seg === 'lists' ? 'Nothing else to block' : 'Inbox zero'}</span>}
          </div>
        )}
      </div>

      {view === 'month' ? (
        <PhoneMonth
          days={days}
          month={anchor}
          today={today}
          events={gridEvents}
          dotOf={(e) => look(e).ink}
          mondayFirst={mondayFirst}
          onPick={(d) => {
            setAnchor(d)
            setView('day')
          }}
          onPage={(dir) => setAnchor((a) => addMonths(a, dir))}
        />
      ) : (
      <PhoneGrid
        ref={gridRef}
        days={days}
        step={viewStep(view)}
        today={today}
        selectedDay={seen}
        markedDays={marked}
        onPickDay={goTo}
        now={now}
        nowCardRef={nowRef}
        events={gridEvents}
        look={look}
        lane={lanes}
        onLaneOpen={(id, trigger) => setLaneAnchor({ id, trigger })}
        pending={marks.pending}
        loading={eventsPending}
        onShift={(n) => {
          setAnchor((a) => addDays(a, n))
          setPeek(0)
        }}
        onPeek={setPeek}
        onTapSlot={(day, minute) => {
          const start = tapStart(minute)
          // The slot stays in view above the sheet and the keyboard (7c).
          gridRef.current?.scrollToMinute(start, SHEET_LEAD)
          setSheet({ k: 'create', day, start })
        }}
        onTapBlock={tapBlock}
        onHoldBlock={holdBlock}
        onTapMore={(hidden) => setSheet({ k: 'more', ids: hidden.map((e) => e.id) })}
        onCommit={commit}
        onDropHeld={dropHeld}
        overlay={
          emptyDay && (
            <div className="pc-empty">
              <EmptyState image="/ds/assets/daisy/future.png" line="A clear day — tap any time to plan" action={{ label: 'Plan my day', onClick: () => setSheet({ k: 'plan' }) }} />
            </div>
          )
        }
      />
      )}

      {/* cal-wave item 19: the Now card, a one-line strip over the grid's foot (tap it to open the card). */}
      {nowOn && (
        <div className="pc-now" ref={nowRef}>
          <NowCard
            events={events}
            tasks={tasks}
            variant="phone"
            onOpen={(e) => {
              setAnchor(cairoDateKey(new Date(e.starts_at)))
              tapBlock(e)
            }}
          />
        </div>
      )}

      {sheet?.k === 'view' && (
        <ActionSheet
          title="View"
          meta="Tap the date title"
          onClose={() => setSheet(null)}
          items={VIEWS.map(({ v, label }) => ({
            label,
            icon: <Icon name="calendar" />,
            hint: v === view ? undefined : v === '3day' ? weekdayRange(visibleDays('3day', anchor, today)) : v === 'week' ? viewTitle(weekPage(anchor, today)) : v === 'month' ? monthTitle(anchor) : undefined,
            selected: v === view,
            onSelect: () => setView(v),
          }))}
        />
      )}
      {laneAnchor && <PartnerBlockDetails key={laneAnchor.id} block={lanes.find((lane) => lane.id === laneAnchor.id)} anchor={laneAnchor} phone onClose={() => setLaneAnchor(null)} />}
      {sheet?.k === 'create' && (sheet.kind ? (
        <QuickCreateSheet initialKind={sheet.kind} day={sheet.day} start={sheet.start} slotRect={slotRect} onClose={() => setSheet(null)} />
      ) : (
        <ActionSheet title="Add to calendar" onClose={() => setSheet((open) => open?.k === 'create' && !open.kind ? null : open)} items={[
          { label: 'Task', icon: <Icon name="tasks" />, onSelect: () => setSheet({ ...sheet, kind: 'task' }) },
          { label: 'Event', icon: <Icon name="calendar" />, onSelect: () => setSheet({ ...sheet, kind: 'event' }) },
          { label: 'Time block', icon: <Icon name="clock" />, onSelect: () => setSheet({ ...sheet, kind: 'block' }) },
        ]} />
      ))}
      {block && (
        <BlockSheet
          key={block.id}
          event={block}
          mode={sheet?.k === 'block' ? sheet.mode : undefined}
          // The details' ⋯ ↔ menu B's Details; a task block's details are its task (the task sheet).
          onMode={(mode) => {
            if (mode === 'details' && block.task_id && taskById.has(block.task_id)) {
              setSheet(null)
              openTask(block.task_id)
            } else setSheet({ k: 'block', id: block.id, start: block.starts_at, mode })
          }}
          onReplan={block.task_id && overdueBlock(block) ? () => setSheet({ k: 'schedule', id: block.task_id!, replan: true }) : undefined}
          look={look(block)}
          slotRect={slotRect}
          pending={marks.pending.has(block.id)}
          onMove={commit}
          onChangeLength={view === 'month' ? undefined : () => gridRef.current?.lift(block.id)}
          onRebind={(ref) => setSheet({ k: 'block', id: ref.id, start: ref.start, mode: sheet?.k === 'block' ? sheet.mode : undefined })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.k === 'more' && (
        <ActionSheet
          title={`${sheet.ids.length} more`}
          meta="At the same time"
          onClose={() => setSheet(null)}
          items={gridEvents
            .filter((e) => sheet.ids.includes(e.id))
            .map((e) => {
              const s = eventSpan(e)
              return { label: e.title, icon: <Icon name={e.task_id ? 'tasks' : 'calendar'} />, hint: rangeText(s.start, s.end), onSelect: () => tapBlock(e) }
            })}
        />
      )}
      {scheduling && sheet?.k === 'schedule' && (
        <ScheduleSheet
          title={scheduling.title}
          duration={railMinutes({ task: scheduling, block: buckets.overdue.find((r) => r.task.id === scheduling.id)?.block ?? null })}
          heading={sheet.replan ? 'Replan' : 'Schedule'}
          events={events}
          onPlace={(startsAt, endsAt) => {
            scheduleTaskWithUndo(scheduling, startsAt, endsAt)
            placed(startsAt)
          }}
          // Phone parity: a chip is completed or opened from here too, not only scheduled.
          onOpen={() => openTask(scheduling.id)}
          onComplete={() => completeTaskWithUndo(scheduling)}
          onClose={() => setSheet(null)}
        />
      )}
      {filing && (
        <ScheduleSheet
          title={inboxTitle(filing)}
          duration={inboxMinutes(filing)}
          events={events}
          onPlace={(startsAt, endsAt) => {
            fileToCalendar(filing, startsAt, endsAt)
            placed(startsAt)
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.k === 'scope' && !sheet.kind && (
        <ActionSheet
          title="Lists"
          meta="What the strip lists"
          onClose={() => setSheet(null)}
          items={[
            ...SMART_LISTS.map((l) => ({ label: l.label, icon: <Icon name="tasks" />, selected: scope.kind === 'smart' && scope.id === l.value, onSelect: () => setScope({ kind: 'smart', id: l.value }) })),
            ...(['project', 'area', 'domain'] as const).map((kind) => ({
              label: kind === 'project' ? 'Project…' : kind === 'area' ? 'Area…' : 'Domain…',
              icon: <Icon name={kind === 'project' ? 'project' : 'projects'} />,
              chevron: true,
              // On the next frame: this sheet clears the sheet state as it closes.
              onSelect: () => window.setTimeout(() => setSheet({ k: 'scope', kind }), 0),
            })),
          ]}
        />
      )}
      {sheet?.k === 'scope' && sheet.kind && (
        <ActionSheet
          title={sheet.kind === 'project' ? 'Project' : sheet.kind === 'area' ? 'Area' : 'Domain'}
          meta="List its tasks"
          onClose={() => setSheet(null)}
          items={(sheet.kind === 'project' ? projects : sheet.kind === 'area' ? areas : domains).map((x) => ({
            label: x.name,
            selected: scope.kind === sheet.kind && scope.id === x.id,
            onSelect: () => setScope({ kind: sheet.kind!, id: x.id }),
          }))}
        />
      )}
      {sheet?.k === 'plan' && (
        <Suspense fallback={null}>
          <MorningRitual onClose={() => setSheet(null)} />
        </Suspense>
      )}
    </div>
  )
}
