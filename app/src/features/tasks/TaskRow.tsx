import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useOpenTask } from './openTask'
import { Ink } from '../../components/dayMark/DayMark'
import { EmojiText } from '../../components/EmojiText'
import { Icon } from '../../components/Icon'
import './TaskRow.css'
import { cachedSubtasks, cachedTask, completeTaskWithUndo, reopenTaskWithUndo, toggleTop3, planWithUndo, unsnoozeTasksWithUndo } from './api'
import { backFromSnooze, isSnoozed, snoozeWhen } from './snooze'
import { useDomains } from '../domains/api'
import { useProjects } from '../projects/api'
import { useAreas } from '../areas/api'
import { daysOverdue, formatDuration, priorityColor, resolveTag, rowLabels, type TaskTag } from './taskDisplay'
import { PRIORITY_LABELS } from './taskMenuSpec'
import { checkAction } from './completion'
import { cairoDateKey, scheduleToday } from '../../lib/dateShortcuts'
import { dayHint } from '../../components/pickerMath'
import { timeText } from '../calendar/eventTime'
import { slotTitleOf } from '../calendar/api'
import { Button, Checkbox, Chip } from '../../components/kit'
import { softNo, useArrivalClass, useMotionEnabled } from '../../lib/motion'
import { RowMenuButton, SelectCircle, SwipeRow } from './SwipeRow'
import type { BulkActions } from './TaskMenu'
import { useRowGrammar } from './useRowGrammar'
import { SubtaskAddButton, SubtaskCount, SubtaskNest, useNestOpen } from './SubtaskNest'
import type { Task } from '../../lib/types'
import { taskMinutes } from '../../../../supabase/functions/_shared/blockLength.ts'

export type { BulkActions } from './TaskMenu'

// ── Shared task row — pixel contract: Tasks.dc.html 1a/1b (open), 2a/2c (done),
// 2b (someday). W1 Today and W3 Planning import this; keep the prop surface additive.
// Gestures + ⋯ menu: the one row grammar (./SwipeRow, ./TaskMenu — Flow Audit §4). ──

function PlaceFact({ tag }: { tag: TaskTag }) {
  return (
    <span className="tr-place" title={tag.label}>
      <span className="tr-place-dot" style={tag.color ? { '--tr-place-color': tag.color } as React.CSSProperties : undefined} />
      {tag.label}
    </span>
  )
}

// The mobile line uses natural widths so a whole fact can be kept or dropped. The subtask
// button always gets room, and the project can ellipsize only if nothing follows it.
function fitRowMeta(line: HTMLDivElement) {
  if (!line.clientWidth) return
  const facts = Array.from(line.children) as HTMLElement[]
  for (const fact of facts) fact.hidden = false
  const widths = facts.map((fact) => Math.max(fact.offsetWidth, fact.scrollWidth))
  const gap = parseFloat(getComputedStyle(line).columnGap) || 0
  const fold = facts.findIndex((fact) => fact.classList.contains('kf-subcount'))
  let available = line.clientWidth - 1
  let shown = 0
  if (fold !== -1) {
    available -= widths[fold] + gap
    shown++
  }
  facts.forEach((fact, i) => {
    if (i === fold) return
    const fits = widths[i] <= available
    const shortProject = fact.classList.contains('tr-place') && available >= 40
    fact.hidden = shown >= 4 || (!fits && !shortProject)
    if (fact.hidden) return
    available -= widths[i] + gap
    shown++
  })
}

function TaskMeta({ desktop, mobile }: { desktop: ReactNode; mobile: ReactNode }) {
  const mobileRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (mobileRef.current) fitRowMeta(mobileRef.current)
  })
  useEffect(() => {
    const line = mobileRef.current
    if (!line) return
    let width = line.clientWidth
    const fit = () => fitRowMeta(line)
    const observer = new ResizeObserver(() => {
      if (width === line.clientWidth) return
      width = line.clientWidth
      fit()
    })
    observer.observe(line)
    document.fonts.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', fit)
    }
  }, [])
  return (
    <div className="tr-meta">
      <div className="tr-meta-desktop">{desktop}</div>
      <div className="tr-meta-mobile" ref={mobileRef}>{mobile}</div>
    </div>
  )
}

// The kit's bordered chip, sized down to sit in the meta line (its own height and 9px desktop
// type are for standalone chips).
const LABEL_CHIP: React.CSSProperties = { height: 'auto', padding: '1px 6px', fontSize: 'inherit', letterSpacing: 'inherit', lineHeight: 'inherit' }

/** A row's labels in its meta (Kai 2026-10-03): up to two kit chips, then "+N". */
export function LabelChips({ labels }: { labels: readonly string[] | null | undefined }) {
  const { shown, more } = rowLabels(labels)
  return (
    <>
      {shown.map((l) => (
        <Chip key={l} tone="bordered" style={LABEL_CHIP}>
          {l}
        </Chip>
      ))}
      {more > 0 && <span aria-label={`${more} more label${more === 1 ? '' : 's'}`}>+{more}</span>}
    </>
  )
}

export interface TaskRowProps {
  task: Task
  highlighted?: boolean
  selected?: boolean
  onToggleSelect?: () => void
  /** Something on the page is selected. On a phone every tap then toggles a row, and the select
   * circle replaces the checkbox (DS-CHANGELOG §3 "Selection mode"). */
  selecting?: boolean
  /** When 2+ tasks are selected, the row's actions menu acts on all of them instead of just this row. */
  bulk?: BulkActions
  /** Hide the inline selection indicator on surfaces that already show selection elsewhere. */
  hideCheckbox?: boolean
  /** Bottom hairline — off for the last row in a group. Default true. */
  border?: boolean
  /** Today's "goal of the day" task id — shows the ✶ Goal chip + a solid star. */
  goalTaskId?: string | null
  /** Most recently completed task id this session — shows "just now ✿" + a loose petal instead of a time. */
  justCompletedId?: string | null
  /** Defaults to `completeTaskWithUndo` (punch 6: toast "Done" + Undo). TasksPage supplies one
   * that also tracks the grace window a just-checked row needs to stay visible in its group so
   * the check/petal animation can play. */
  onComplete?: (task: Task) => void
  /** Defaults to `reopenTaskWithUndo` (Polish F2a: toast "Reopened" + Undo) — the filled ✓, the
   * menu's Reopen, and a second click on a just-checked box. TasksPage supplies one that also
   * ends the row's grace window. */
  onReopen?: (task: Task) => void
}

export function TaskRow({
  task,
  highlighted,
  selected,
  onToggleSelect,
  selecting,
  bulk,
  hideCheckbox,
  border = true,
  goalTaskId,
  justCompletedId,
  onComplete = (t: Task) => void completeTaskWithUndo(t),
  onReopen = (t: Task) => void reopenTaskWithUndo(t),
}: TaskRowProps) {
  const { data: domains = [] } = useDomains()
  const { data: projects = [] } = useProjects()
  const { data: areas = [] } = useAreas()
  const openTask = useOpenTask()
  const [checking, setChecking] = useState(false)
  const motionOn = useMotionEnabled()
  const arrive = useArrivalClass() // T11: a done row that lands later (a check, a reopen's way back) breathes in

  const done = task.status === 'done'
  // `checking` never resets once set — reopening a done row (checkbox click or the
  // "Reopen" menu item) would otherwise render it with a stale strikethrough/checked look.
  // T5: a list holding a just-ticked row (useCompletingRows) draws it open while it's really done,
  // so an Undo inside that window shows only as completed_at clearing — that resets it too.
  const finished = done || !!task.completed_at
  const wasDone = useRef(finished)
  useEffect(() => {
    if (wasDone.current && !finished) setChecking(false)
    wasDone.current = finished
  }, [finished])
  const someday = task.someday && !done
  const tag = resolveTag(task, domains, projects, areas)
  const overdueDays = !done && !task.someday && task.due_at ? daysOverdue(task.due_at) : 0
  const overdue = overdueDays > 0
  const isGoal = task.top3 && !!goalTaskId && task.id === goalTaskId
  // Snooze: the Snoozed list's row says when it's back and has Unsnooze; one back today says so.
  const snoozed = !done && isSnoozed(task)
  const back = !snoozed && backFromSnooze(task)
  const justCompleted = done && !!justCompletedId && task.id === justCompletedId

  // Polish F2a: inside Tasks' grace window a just-checked row is still drawn open with its box
  // checked — a second click there used to complete it again. It now reopens (checkAction).
  function handleCheck() {
    if (checkAction(done, checking) === 'reopen') {
      handleReopen()
      return
    }
    setChecking(true)
    onComplete(task)
  }

  function handleReopen() {
    setChecking(false)
    onReopen(task)
  }

  // J-3 (K-d, 2026-09-24): right-click never changes the selection. The menu acts on this row, or
  // on the whole selection when this row is part of it (bulk).
  // Subtasks A: a parent draws its subtasks under it (./SubtaskNest), ⋯ → Add a subtask opens the add line.
  const parent = !task.parent_task_id
  const nestOpen = useNestOpen(task) && parent && !done && !someday
  const grammar = useRowGrammar(task, { projects, domains, areas, selected, onToggleSelect, selecting, bulk, nest: parent, actions: { reopen: handleReopen } })
  // T16: leaving selection mode, the checkbox fades back in where the select circle was (120ms; the
  // circle's own fade-in is TaskRow.css). Read on the render where `selecting` turns off.
  const wasSelecting = useRef(false)
  useEffect(() => {
    wasSelecting.current = !!grammar.selecting
  })
  const swapIn = wasSelecting.current && !grammar.selecting ? ' tr-check-return' : ''

  // Ctrl/Cmd+click toggles selection — the mouse path on surfaces with no checkbox (Planning
  // board). Capture phase so it never also completes/stars; DOM-contains check skips clicks
  // bubbling up (via the React tree) from this row's portaled menus.
  function selectClick(e: React.MouseEvent) {
    if (!(e.ctrlKey || e.metaKey) || !onToggleSelect || !e.currentTarget.contains(e.target as Node)) return
    e.preventDefault()
    e.stopPropagation()
    onToggleSelect()
  }

  // J-8: tap the row = open the task. (A tap on a row swiped open closes it instead — SwipeRow.)
  const openDetail = () => openTask(task.id)

  const rowState = {
    'data-rule': (border && !nestOpen) || undefined,
    'data-highlighted': highlighted || undefined,
    'data-active': (selected || grammar.menuOpen) || undefined,
    'data-menu-open': grammar.menuOpen || undefined,
  }
  const more = !grammar.selecting && <RowMenuButton title={task.title} onOpen={grammar.openMenu} />
  const openPlan = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    grammar.openPlan({ x: r.left, y: r.bottom })
  }
  const plan = (className: string) => (
    <button type="button" className={`tr-tool ${className}`} onClick={openPlan} aria-label="Plan" title="Plan" aria-haspopup="menu">
      <Icon name="calendar" size={16} />
    </button>
  )

  if (done) {
    const facts = justCompleted ? <span>Just now &#10047;</span> : (
      <>
        {task.completed_at && <span>Done {timeText(new Date(task.completed_at))}</span>}
        {tag && <PlaceFact tag={tag} />}
      </>
    )
    return (
      <div
        id={`task-${task.id}`}
        className={`task-row tr-quiet tr-content tr-done kf-lift${arrive ? ` ${arrive}` : ''}`}
        tabIndex={highlighted ? 0 : -1}
        onContextMenu={grammar.onContextMenu}
        data-just-done={justCompleted || undefined}
        {...rowState}
      >
        <span className="tr-check" title="Reopen">
          <Checkbox checked size={18} onChange={handleReopen} ariaLabel={`Reopen "${task.title}"`} />
        </span>
        <div className="tr-body" onClick={openDetail}>
          <div className="tr-title"><Ink on><EmojiText text={task.title} /></Ink></div>
          <TaskMeta desktop={facts} mobile={facts} />
        </div>
        <div className="tr-actions">
          <button type="button" className="tr-tool tr-tool-text tr-fine-action" onClick={handleReopen}>Reopen</button>
          {more}
        </div>
        {justCompleted && <span className="tr-petal tr-petal-done" />}
        {grammar.menuNode}
      </div>
    )
  }

  if (someday) {
    const fact = tag && <PlaceFact tag={tag} />
    return (
      <SwipeRow
        id={`task-${task.id}`}
        className="task-row tr-quiet tr-someday kf-lift"
        tabIndex={highlighted ? 0 : -1}
        onContextMenu={grammar.onContextMenu}
        onClickCapture={selectClick}
        contentClassName="tr-content"
        {...rowState}
        {...grammar.swipeProps}
        overlay={grammar.menuNode}
      >
        <span className={`tr-check${swapIn}`}>
          {grammar.selecting ? <SelectCircle on={!!selected} title={task.title} /> : <Checkbox checked={false} size={18} onChange={handleCheck} label={task.title} />}
        </span>
        <div className="tr-body" onClick={openDetail}>
          <div className="tr-title"><EmojiText text={task.title} /></div>
          {fact && <TaskMeta desktop={fact} mobile={fact} />}
        </div>
        {!grammar.selecting && (
          <div className="tr-actions">
            <Button type="button" variant="secondary" className="tr-someday-hover" onClick={() => planWithUndo(task, scheduleToday())}>↗ Today</Button>
            {plan('tr-someday-hover')}
            {more}
          </div>
        )}
      </SwipeRow>
    )
  }

  const today = cairoDateKey(new Date())
  const dueDay = task.due_at ? cairoDateKey(new Date(task.due_at)) : null
  const due = dueDay && (dueDay === today ? 'Today' : dayHint(dueDay, today))
  const start = task.scheduled_start ? new Date(task.scheduled_start) : null
  const startDay = start && cairoDateKey(start)
  const when = start && startDay
    ? `${startDay === today ? 'Today' : dayHint(startDay, today)} ${timeText(start)}`
    : due
  const slot = start && slotTitleOf(task)
  const late = overdue ? `Overdue ${overdueDays}d` : null
  const timing = start ? [when, late && due && `${late} (${due})`, slot && `in ${slot}`].filter(Boolean).join(' · ')
    : [late, when].filter(Boolean).join(' · ')
  const snooze = snoozed ? `Snoozed · back ${snoozeWhen(task.snoozed_until!)}` : back ? 'Back from snooze' : null
  const minutes = taskMinutes(task)
  const priority = task.priority == null ? null : PRIORITY_LABELS[task.priority]
  const parentTitle = task.parent_task_id ? cachedTask(task.parent_task_id)?.title : null
  const [label] = task.labels ?? []
  const moreLabels = (task.labels?.length ?? 0) - 1
  const foldable = parent && cachedSubtasks(task.id).length > 0
  const leading = [
    timing && <span key="when" className={overdue ? 'tr-overdue' : start ? 'tr-timed' : undefined} title={timing}>{timing}</span>,
    snooze && <span key="snooze" className="tr-timed" title={snooze}>{snooze}</span>,
  ].filter(Boolean)
  const trailing = [
    isGoal && <span key="goal" className="tr-goal">✶ Goal</span>,
    foldable && <SubtaskCount key="subtasks" parent={task} />,
  ].filter(Boolean)
  // Reserve room for the goal and the fold control before filling in secondary details.
  const durationFact = minutes != null && <span key="duration">{formatDuration(minutes)}</span>
  const placeFact = tag && <PlaceFact key="place" tag={tag} />
  const priorityFact = priority && (
    <span key="priority" className="tr-priority" style={{ '--tr-priority-color': priorityColor(task.priority) } as React.CSSProperties}>
      <Icon name="priority" size={12} />
      <span>{priority}</span>
    </span>
  )
  const labelFact = label && <span key="labels" className="tr-label" title={task.labels.join(', ')}>{label}{moreLabels > 0 && ` +${moreLabels}`}</span>
  const parentFact = parentTitle && <span key="parent" title={`Subtask of "${parentTitle}"`}>↳ <EmojiText text={parentTitle} /></span>
  const repeatFact = task.recurrence_rule && <span key="repeat" title="Repeats" aria-label="Repeats">↻</span>
  const details = [durationFact, placeFact, priorityFact, labelFact, parentFact, repeatFact]
    .filter(Boolean).slice(0, 4 - leading.length - trailing.length)
  const mobileFacts = [
    late && <span key="late" className="tr-overdue">{late}</span>,
    when && (start || !late) && <span key="when" className={start ? 'tr-timed' : undefined}>{when}</span>,
    snooze && <span key="snooze" className="tr-timed">{snooze}</span>,
    ...trailing,
    placeFact, priorityFact, labelFact, durationFact, parentFact, repeatFact,
    slot && <span key="slot" className="tr-timed">In {slot}</span>,
    late && due && <span key="due" className="tr-overdue tr-overdue-date">· {due}</span>,
  ]
  const bulkSelected = selected && bulk && bulk.count > 1
  const starLabel = task.top3 ? 'Remove from Top 3' : 'Add to Top 3'
  const star = (device: 'desktop' | 'phone') => (
    <button
      type="button"
      className={`kf-star tr-tool tr-star tr-star-${device}${task.top3 ? ' is-on' : ' tr-fine-action'}`}
      aria-pressed={task.top3}
      title={starLabel}
      aria-label={starLabel}
      onClick={(e) => toggleTop3(task) || softNo(e.currentTarget)}
    >
      <Icon name="star" size={16} fill={task.top3 ? 'currentColor' : 'none'} />
    </button>
  )

  return (
    <>
      <SwipeRow
        id={`task-${task.id}`}
        data-tour="task-row"
        className={`task-row tr-quiet kf-lift${checking ? ' tr-checking' : ''}`}
        tabIndex={highlighted ? 0 : -1}
        onContextMenu={grammar.onContextMenu}
        onClickCapture={selectClick}
        contentClassName="tr-content"
        {...rowState}
        {...grammar.swipeProps}
        overlay={grammar.menuNode}
      >
        {!hideCheckbox && selected && onToggleSelect && (
          <button type="button" className="tr-select is-on kf-hit" onClick={onToggleSelect} aria-label={`Deselect "${task.title}"`}>
            <Icon name="check" size={12} />
          </button>
        )}
        <span className={`tr-check${swapIn}`} data-overdue={overdue || undefined}>
          {grammar.selecting ? (
            <SelectCircle on={!!selected} title={task.title} />
          ) : (
            <Checkbox label={task.title} checked={checking} size={18} bloom={task.top3} onChange={handleCheck} />
          )}
          {checking && motionOn && task.top3 && <span className="tr-petal tr-petal-live" />}
        </span>

        <div className="tr-body" onClick={openDetail}>
          <div className="tr-title">
            <span className={checking ? 'tr-title-strike' : undefined}><Ink on={checking} gold={task.top3}><EmojiText text={task.title} /></Ink></span>
          </div>
          <TaskMeta desktop={<>{leading}{details}{trailing}</>} mobile={mobileFacts} />
        </div>

        {!grammar.selecting && (
          <div className="tr-actions">
            {/* The bulk menu omits single-task actions. Keep them available on that row. */}
            {bulkSelected && parent && <SubtaskAddButton parent={task} />}
            {bulkSelected && snoozed && (
              <button type="button" className="tr-tool tr-tool-text" onClick={() => unsnoozeTasksWithUndo([task])}>Unsnooze</button>
            )}
            {plan('tr-fine-action')}
            {star('phone')}
            {more}
            {star('desktop')}
          </div>
        )}
      </SwipeRow>
      <SubtaskNest show={nestOpen} parent={task} rule={border} />
    </>
  )
}
