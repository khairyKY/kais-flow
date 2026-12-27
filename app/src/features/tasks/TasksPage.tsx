import { Suspense, lazy, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EmojiText } from '../../components/EmojiText'
import { FunnelIcon, SortIcon } from '../../components/controlIcons'
import { Icon } from '../../components/Icon'
import { Select } from '../../components/Select'
import { ContextMenu } from '../../components/ContextMenu'
import { DatePicker } from '../../components/DatePicker'
import { dayHint } from '../../components/pickerMath'
import { Link, useSearchParams } from 'react-router'
import { useOpenTask } from './openTask'
import { useDomains, createDomain, renameDomain } from '../domains/api'
import { DomainList, useDomainMenu } from '../domains/DomainList'
import { RenameField } from '../../components/RenameField'
import { useProjects } from '../projects/api'
import { useAreas } from '../areas/api'
import { NewProjectModal } from '../projects/NewProjectModal'
import { useCalendarRows } from '../calendar/api'
import { useTasks, completeTask, completeTaskWithUndo, undoCompletion, reopenTaskWithUndo, rescheduleDue, planWithUndo, toggleTop3, toggleTop3ManyWithUndo, duplicateTasksWithUndo, moveTasksWithUndo, rescheduleTasksWithUndo, somedayTasksWithUndo, snoozeTasksWithUndo, deleteTasksWithUndo, moveToTomorrowWithUndo, type CompletionUndo } from './api'
import { PlanMenu } from './PlanMenu'
import { todayFor } from './planMath'
import { checkAction } from './completion'
import { TaskRow, type BulkActions } from './TaskRow'
import { effectiveDomainId, filterByList, groupTasks, SMART_LISTS, type SmartList, type TaskGroup } from './grouping'
import { isSnoozed } from './snooze'
import { buildListBindings } from './listShortcuts'
import { useListVerbs } from './useListVerbs'
import { moveInListWithUndo } from './api'
import { labelOptions } from './taskDisplay'
import { parseCommand } from '../command-bar/parseCommand'
import { addTypedTask } from '../command-bar/quickAdd'
import { useListKeys } from '../../components/useListKeys'
import { MovePicker } from './MovePicker'
import { LabelPicker } from './LabelPicker'
import { LabelManagerOverlay } from './LabelManager'
import { useLabels } from './labels'
import { placeKey, type MoveTarget } from './move'
import { BulkBar } from '../../components/BulkBar'
import { DragRow, DropZone, type DragLoad } from '../../components/drag'
import { dropTasks, taskVerdict, type FileSpot } from './fileDrop'
import { ErrorCard, OfflineChip, Skeleton } from '../../components/States'
import { claimDayComplete, DAY_DONE_DWELL_MS } from '../today/dayComplete'
import { listState } from '../journal/journalDay'
import { useOnline } from '../../lib/useOnline'
import { Button, SectionLabel } from '../../components/kit'
import { rowAnchor } from '../../lib/rowAnchor'
import { cairoDateKey, scheduleNextWeek, scheduleToday, scheduleTomorrow } from '../../lib/dateShortcuts'
import { useEscapeStack } from '../../lib/overlayStack'
import { flipRows, scrollBehavior, useCompletingRows, useMotionEnabled, useWasLoading, staggerDelay } from '../../lib/motion'
import { Collapse } from '../../components/Collapse'
import { toastUndo } from '../../lib/undo'
import { seedPlant } from '../../lib/seedPlant'
import { legacyGoalId } from '../today/goalStore'
import { goalIdOf } from '../today/top3Order'
import { cachedStarEvents } from '../today/api'
import { CaptureCta } from '../capture/CaptureCta'
import { findDuplicateClusters } from '../import/dedupe'
import type { Area, Domain, Project, SmartListRow, Task } from '../../lib/types'
import { nestOut } from './subtasks'
import { useSubtaskUi } from './subtaskStore'
import { openCount, smartTasks, useSmartLists } from '../smart-lists/api'
import { describeFilter, readFilter, type SmartFilter } from '../../../../supabase/functions/_shared/smartList.ts'
import { cherryStage } from '../../lib/growthStages'
import './tasksPage.css'

// "Save as smart list" starts from what the page shows: its tab's days, its domain chip, its label.
const TAB_WHEN: Partial<Record<Tab, SmartFilter['when']>> = { today: ['overdue', 'today'], week: ['overdue', 'next7'], overdue: ['overdue'], someday: ['someday'] }
const SmartListEditor = lazy(() => import('../smart-lists/SmartListEditor').then((m) => ({ default: m.SmartListEditor })))

const A = '/ds/assets'
const GROUP_CAP = 50 // U-7: rows per group before "Show N more"

function isToday(iso: string | null): boolean {
  if (!iso) return false
  return cairoDateKey(new Date(iso)) === cairoDateKey(new Date())
}

function daysSince(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 86400000
}

/** Scrolls a deep-linked task row into view once it exists in the rendered list. */
function useDeepLinkScroll(focusId: string | null, tasks: Task[]): void {
  useEffect(() => {
    if (!focusId) return
    document.getElementById(`task-${focusId}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' })
  }, [focusId, tasks])
}

export type SortKey = 'smart' | 'due' | 'priority' | 'title'
const SORT_KEYS: readonly SortKey[] = ['smart', 'due', 'priority', 'title']
const SORT_OPTION_LABELS: Record<SortKey, string> = { smart: 'Smart', due: 'Due', priority: 'Priority', title: 'A–Z' }

/** Reorders tasks inside each display group. `smart` keeps groupTasks' own date order. */
function applySort(groups: TaskGroup[], sort: SortKey): TaskGroup[] {
  if (sort === 'smart') return groups
  const cmp = (a: Task, b: Task) => {
    if (sort === 'title') return a.title.localeCompare(b.title)
    if (sort === 'priority') return (a.priority ?? 99) - (b.priority ?? 99)
    return new Date(a.due_at ?? a.scheduled_start ?? 8.64e15).getTime() - new Date(b.due_at ?? b.scheduled_start ?? 8.64e15).getTime()
  }
  return groups.map((g) => ({ ...g, tasks: [...g.tasks].sort(cmp) }))
}

function parseList(raw: string | null): SmartList | null {
  return SMART_LISTS.includes(raw as SmartList) ? (raw as SmartList) : null
}

type Tab = 'today' | 'week' | 'month' | 'overdue' | 'upcoming' | 'someday' | 'done' | 'all' | 'snoozed'
const VIEW_NAMES: Record<Tab, string> = {
  today: 'Today', week: 'This week', month: 'This month', overdue: 'Overdue',
  upcoming: 'Upcoming', someday: 'Someday', snoozed: 'Snoozed', done: 'Done', all: 'All',
}

// Punch 27: `/tasks?list=all` is the stable deep-link contract for "every open task" —
// Today's "View all →" (WA-4), Inbox filing feedback, and search deep links all target it
// (optionally with `&focus=<taskId>` to scroll + highlight the row).
function tabOf(rawList: string | null, list: SmartList | null): Tab | null {
  if (rawList === 'done') return 'done'
  if (rawList === null) return 'today'
  return list
}

// The page's metadata, and the quiet count or time beside a section label (D6).
const META: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', whiteSpace: 'nowrap' }
// Bound Journal (D1 · D3 · D4 · D7): an Organize card is a tool — 16px corners, flat, a hairline; no tape, no tilt.
const RAIL_CARD: React.CSSProperties = { background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 16px 14px' }
const MANAGE_LABELS = ' manage' // a label is trimmed, so none starts with a space
const CARET = <Icon name="chevdown" size={14} className="tasks-caret" />

function keepButtonActivation(e: React.KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
}

function minutesLabel(total: number): string {
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return [hours ? `${hours}h` : '', minutes ? `${minutes}m` : ''].filter(Boolean).join(' ')
}

type TaskViewOption = { value: string; label: string; count: number }

function TaskViewControls({ active, name, options, summary, flower, onView, sort, onSort, labels, label, onLabel, onManageLabels, more, onMore }: {
  active: string
  name: string
  options: TaskViewOption[]
  summary: string
  flower: string
  onView: (value: string) => void
  sort: SortKey
  onSort: (sort: SortKey) => void
  labels: string[]
  label: string | null
  onLabel: (label: string | null) => void
  onManageLabels: (at: { x: number; y: number }) => void
  more: boolean
  onMore: () => void
}) {
  const labelRef = useRef<HTMLButtonElement>(null)
  const viewTrigger = useRef<HTMLButtonElement>(null)
  const viewHint = useRef<HTMLSpanElement>(null)
  const [viewAt, setViewAt] = useState<{ x: number; y: number } | null>(null)
  const focusValue = options.some((option) => option.value === active) ? active : options[0]?.value

  useLayoutEffect(() => {
    if (viewAt) viewHint.current?.closest<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [viewAt, focusValue])

  function openView() {
    const rect = viewTrigger.current?.getBoundingClientRect()
    if (rect) setViewAt({ x: rect.left, y: rect.bottom + 4 })
  }

  function closeView() {
    if (viewHint.current?.closest('[role="menu"]')?.contains(document.activeElement)) {
      viewTrigger.current?.focus({ preventScroll: true })
    }
    setViewAt(null)
  }

  return (
    <header className="tasks-header">
      {/* The page's own flower: its stage is the day's real state (cherryStage). Night 1b: rim-lit. */}
      <img className="tasks-flower" src={flower} alt="" />
      <span className="tasks-meta tasks-view-summary">{summary}</span>
      <h1 className="tr-tabstrip tasks-view-title" onKeyDown={(e) => {
        if (e.target === viewTrigger.current) {
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !viewAt) {
            e.preventDefault()
            e.stopPropagation()
            openView()
          } else keepButtonActivation(e)
          return
        }
        const menu = (e.target as HTMLElement).closest('[role="menu"]')
        if (!menu) return
        if (e.key === 'Tab') {
          closeView()
          return
        }
        keepButtonActivation(e)
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
        const current = items.indexOf(document.activeElement as HTMLButtonElement)
        const step = e.key === 'ArrowUp' ? -1 : 1
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (current + step + items.length) % items.length
        items[next]?.focus()
      }}>
        <button
          ref={viewTrigger}
          type="button"
          aria-label={`Switch task view, ${name}`}
          aria-haspopup="menu"
          aria-expanded={viewAt !== null}
          className="tasks-view-trigger"
          onMouseDown={(e) => { if (viewAt) e.stopPropagation() }}
          onClick={() => viewAt ? closeView() : openView()}
        >
          <span className="tasks-ellipsis"><EmojiText text={name} /></span>{CARET}
        </button>
        {viewAt && (
          <ContextMenu
            label="Task views"
            position={viewAt}
            onClose={closeView}
            items={options.map(({ value, label, count }) => ({
              label,
              onClick: () => onView(value),
              hint: (
                <span className="tasks-view-count" ref={value === focusValue ? viewHint : undefined}>
                  {count}
                  <span className="tasks-view-current">{value === active && <Icon name="check" size={14} label="Current view" />}</span>
                </span>
              ),
            }))}
          />
        )}
      </h1>
      <div className="tasks-tools">
        <Select
          value={label ?? ''}
          triggerRef={labelRef}
          onChange={(value) => {
            if (value !== MANAGE_LABELS) return onLabel(value || null)
            const rect = labelRef.current?.getBoundingClientRect()
            onManageLabels({ x: rect?.left ?? 0, y: (rect?.bottom ?? 0) + 4 })
          }}
          options={[{ value: '', label: 'All labels' }, ...labels.map((name) => ({ value: name, label: name })), { value: MANAGE_LABELS, label: 'Manage labels…' }]}
          title="Filter by label"
          ariaLabel="Label filter"
          className="tasks-tool"
          display={<><FunnelIcon size={14} /><span className="tasks-ellipsis">{label ?? 'Label: All'}</span>{CARET}</>}
        />
        <Select
          value={sort}
          onChange={(value) => onSort(value as SortKey)}
          options={SORT_KEYS.map((key) => ({ value: key, label: SORT_OPTION_LABELS[key] }))}
          title="Change sort order"
          ariaLabel="Sort order"
          className="tasks-tool"
          display={<><SortIcon size={14} /><span>{SORT_OPTION_LABELS[sort]}</span>{CARET}</>}
        />
        <button
          type="button"
          className="tasks-tool tasks-more"
          aria-label="More task controls"
          aria-expanded={more}
          aria-controls="tasks-more-controls"
          onKeyDown={keepButtonActivation}
          onClick={onMore}
        >
          <Icon name="dots" size={16} />
        </button>
      </div>
    </header>
  )
}

function TaskGroupCard({ name, summary, open, onToggle, overdue, action, children }: {
  name: string
  summary: ReactNode
  open: boolean
  onToggle: () => void
  overdue?: boolean
  action?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className="tasks-group" data-overdue={overdue || undefined}>
      <div className="tasks-group-heading">
        <button
          type="button"
          className="tasks-group-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          onKeyDown={keepButtonActivation}
        >
          <Icon name={open ? 'chevdown' : 'chevright'} size={14} className="tasks-caret" />
          <span>{name}</span>
          <span className="tasks-meta">{summary}</span>
        </button>
        {action}
      </div>
      <Collapse id={id} open={open}>{children}</Collapse>
    </div>
  )
}

const QUICK_DATES = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'next-week', label: 'Next week' },
  { value: 'pick', label: 'Pick a date' },
  { value: 'none', label: 'No date' },
]

function TaskQuickAdd({ hidden, today, domains, projects, now, motion }: {
  hidden: boolean
  today: boolean
  domains: Domain[]
  projects: Project[]
  now: Date
  motion: boolean
}) {
  const [title, setTitle] = useState('')
  const [date, setDate] = useState<string | null>(null)
  const [projectId, setProjectId] = useState('')
  const [label, setLabel] = useState('')
  const { labels } = useLabels()
  const inputRef = useRef<HTMLInputElement>(null)
  const dateTrigger = useRef<HTMLButtonElement>(null)
  const [dateAt, setDateAt] = useState<{ x: number; y: number } | null>(null)
  const dateChoice = date ?? (today ? 'today' : 'none')
  const quickDate = QUICK_DATES.find((option) => option.value === dateChoice)
  const customDate = quickDate ? null : dateChoice
  const dateLabel = quickDate?.label ?? dayHint(cairoDateKey(new Date(dateChoice)), cairoDateKey(now))
  const fallbackDue = dateChoice === 'today' ? now.toISOString()
    : dateChoice === 'tomorrow' ? scheduleTomorrow(now)
    : dateChoice === 'next-week' ? scheduleNextWeek(now)
    : customDate
  function closeDatePicker() {
    dateTrigger.current?.focus({ preventScroll: true })
    setDateAt(null)
  }
  const project = projects.find((p) => p.id === projectId)
  const labelName = labels.find((entry) => entry.name === label)?.name ?? ''

  if (hidden) return null
  return (
    <form
      className="tasks-quick-add"
      data-active={!!title || dateAt !== null || undefined}
      onSubmit={(e) => {
        e.preventDefault()
        const text = title.trim()
        if (!text) return
        const parsed = parseCommand(title, domains, projects, { zone: 'cairo' })
        if (!parsed.projectId && !parsed.domainId && project) {
          parsed.projectId = project.id
          parsed.domainId = project.domain_id
          parsed.projectMatch = project.name
        }
        if (labelName && !parsed.labels.includes(labelName)) parsed.labels.push(labelName)
        addTypedTask(parsed, text, parsed.projectMatch ?? parsed.domainMatch, fallbackDue)
        seedPlant(e.currentTarget, motion)
        setTitle('')
        setDate(null)
        setProjectId('')
        setLabel('')
      }}
    >
      <span aria-hidden="true" className="tasks-quick-icon"><Icon name="plus" size={17} /></span>
      <input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        aria-label="Quick add task"
        placeholder={dateChoice === 'today' ? 'Quick add task for today' : 'Quick add task'}
        enterKeyHint="done"
      />
      <div
        className="tasks-quick-chips"
        onMouseDown={(e) => {
          // Keep the input focused until activation so iOS can't hide the chip before click.
          if (document.activeElement === inputRef.current && (e.target as Element).closest('.tasks-quick-chip')) e.preventDefault()
        }}
        onClickCapture={(e) => {
          (e.target as Element).closest<HTMLButtonElement>('.tasks-quick-chip')?.focus({ preventScroll: true })
        }}
      >
        <Select
          value={customDate ? 'pick' : dateChoice}
          triggerRef={dateTrigger}
          onChange={(value) => {
            if (value !== 'pick') return setDate(value)
            const rect = dateTrigger.current?.getBoundingClientRect()
            if (rect) setDateAt({ x: rect.left, y: rect.bottom + 4 })
          }}
          options={QUICK_DATES}
          ariaLabel="Quick add date"
          className="tasks-quick-chip"
          display={<><Icon name="calendar" size={14} /><span className="tasks-ellipsis">{dateLabel}</span></>}
        />
        <Select
          value={project?.id ?? ''}
          onChange={setProjectId}
          options={[{ value: '', label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
          ariaLabel="Quick add project"
          className="tasks-quick-chip"
          display={<><Icon name="project" size={14} /><span className="tasks-ellipsis">{project?.name ?? 'Project'}</span></>}
        />
        <Select
          value={labelName}
          onChange={setLabel}
          options={[{ value: '', label: 'No label' }, ...labels.map(({ name }) => ({ value: name, label: name }))]}
          ariaLabel="Quick add label"
          className="tasks-quick-chip"
          display={<><Icon name="label" size={14} /><span className="tasks-ellipsis">{labelName || 'Label'}</span></>}
        />
      </div>
      {dateAt && (
        <DatePicker
          title="Pick a date"
          position={dateAt}
          trigger={dateTrigger}
          value={fallbackDue}
          onPick={setDate}
          onClose={closeDatePicker}
        />
      )}
    </form>
  )
}

function InlineAdd({ label, placeholder, onSubmit }: { label: string; placeholder: string; onSubmit: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  if (!open) {
    return (
      <button type="button" className="tasks-rail-action" onClick={() => setOpen(true)}>
        ＋ {label}
      </button>
    )
  }
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(value.trim()); setValue(''); setOpen(false) }}
      className="tasks-rail-add"
    >
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => { if (!value.trim()) setOpen(false) }}
        placeholder={placeholder}
      />
    </form>
  )
}

function OrganizeRail({ domains, projects, areas, tasks }: { domains: Domain[]; projects: Project[]; areas: Area[]; tasks: Task[] }) {
  const open = tasks.filter((t) => t.status === 'todo')
  // "New area" / "New project" open the rich designed modal (shared with Projects);
  // "Add domain" keeps InlineAdd — no designed rich form exists for domains.
  const [newModal, setNewModal] = useState<'standard' | 'area' | null>(null)
  return (
    // deviation(2026-07-18 audit): rail pinned (sticky + own scroll) while the list scrolls —
    // neither the code nor the export pinned it; Kai wants it pinned.
    // Punch 30: maxHeight was 100vh, but the scrollport is 100dvh minus the 42px topbar and
    // the content area's 30px top padding — the overhang clipped the bottom of the Projects
    // card even when the rail's own scrollbar was at the end. Sized to the worst case
    // (unscrolled page) so all three tape cards render fully at 100% zoom.
    <div className="tasks-organize" onKeyDown={keepButtonActivation}>
      {/* R4-19 (2026-07-20 audit): "should be a bit more of a header… the same font as the title
          of the page… make it a bit more subtle, but to still be visible." Was 9.5px uppercase
          mono in --ink-faint, reading as a caption. Now the display face the page titles use,
          at a quiet weight and size — present without shouting. */}
      {/* Punch 30: header centered over the card stack (was left-aligned). */}
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 500, letterSpacing: '-0.01em', color: 'var(--ink-muted)', marginBottom: 2, textAlign: 'center' }}>Organize</div>

      <div style={RAIL_CARD}>
        <SectionLabel action={<span style={META}>{domains.length}</span>}>Domains</SectionLabel>
        {/* Kai 2026-10-06: each domain renames in place, ⋯ / right-click → Rename · Colour · Merge · Delete. */}
        <div style={{ marginTop: 11, display: 'flex', flexDirection: 'column', gap: 9 }}>
          <DomainList domains={domains} meta={(d) => open.filter((t) => effectiveDomainId(t, projects, areas) === d.id).length} />
        </div>
        <InlineAdd label="Add domain" placeholder="New domain…" onSubmit={(name) => createDomain(name)} />
      </div>

      <div style={RAIL_CARD}>
        <SectionLabel action={<span style={META}>{areas.length}</span>}>Areas</SectionLabel>
        <div style={{ marginTop: 11, display: 'flex', flexWrap: 'wrap', gap: 7 }}>
          {/* Motion 2d: an area takes a dragged task (Move to… by drag). */}
          {areas.map((a) => (
            <DropZone key={a.id} id={`rail:${a.id}`} spot={{ kind: 'place', label: a.name, to: { kind: 'area', id: a.id, domainId: a.domain_id, name: a.name } }} style={{ fontSize: 'var(--fs-caption)', color: 'var(--ink-muted)', border: '1px solid var(--line-solid)', borderRadius: 999, padding: '5px 11px' }}><EmojiText text={a.name} /></DropZone>
          ))}
        </div>
        <button type="button" className="tasks-rail-action" onClick={() => setNewModal('area')}>
          ＋ New area
        </button>
      </div>

      <div style={RAIL_CARD}>
        <SectionLabel action={<span style={META}>{projects.length}</span>}>Projects</SectionLabel>
        <div style={{ marginTop: 11, display: 'flex', flexDirection: 'column', gap: 11 }}>
          {projects.slice(0, 4).map((p) => {
            const inProject = tasks.filter((t) => t.project_id === p.id)
            const done = inProject.filter((t) => t.status === 'done').length
            // ponytail: real Projects milestones aren't built yet — proxy % done-tasks/total,
            // upgrade to the weighted milestone % once that feature lands.
            const pct = inProject.length === 0 ? 0 : Math.round((done / inProject.length) * 5) * 20
            const domainName = domains.find((d) => d.id === p.domain_id)?.name ?? 'No domain'
            return (
              // Motion 2d: a project takes a dragged task (Move to… by drag).
              <DropZone key={p.id} id={`rail:${p.id}`} spot={{ kind: 'place', label: p.name, to: { kind: 'project', id: p.id, domainId: p.domain_id, name: p.name } }} style={{ display: 'flex', alignItems: 'center', gap: 10, borderRadius: 8 }}>
                <img src={`${A}/wisteria/p${pct}.png`} alt="" style={{ height: 30 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, color: 'var(--ink-body)' }}><EmojiText text={p.name} /></div>
                  <div style={META}>{domainName} · {pct === 100 ? 'Done' : `${pct}%`}</div>
                </div>
              </DropZone>
            )
          })}
        </div>
        <button type="button" className="tasks-rail-action" onClick={() => setNewModal('standard')}>
          ＋ New project
        </button>
      </div>

      {newModal && <NewProjectModal onClose={() => setNewModal(null)} defaultType={newModal} domains={domains} />}
    </div>
  )
}

// Effects 1a — the Done view's ambient petals. Positions/sizes are the export's two originals
// plus a third (the recipe asks for 3-5); `rest` is the static rotation used when motion is off.
const DONE_PETALS = [
  { right: 18, top: -4, w: 11, h: 9, opacity: 0.85, dur: 7, delay: 0, rest: 24 },
  { right: 120, top: 64, w: 9, h: 7, opacity: 0.55, dur: 9, delay: 2.4, rest: -18 },
  { right: 66, top: 18, w: 8, h: 6, opacity: 0.45, dur: 8, delay: 4.8, rest: 8 },
]

/** The Done view's two lists — today's, newest first, and the rest of the last 30 days. */
function doneLists(tasks: Task[]): { doneToday: Task[]; doneEarlier: Task[] } {
  const doneRecent = tasks.filter((t) => t.status === 'done' && t.completed_at && daysSince(t.completed_at) <= 30)
  const newest = (a: Task, b: Task) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')
  return { doneToday: doneRecent.filter((t) => isToday(t.completed_at)).sort(newest), doneEarlier: doneRecent.filter((t) => !isToday(t.completed_at)).sort(newest) }
}

function DoneView({ tasks, motion, justCompletedId, expanded, setExpanded, todayOpen, onToggleToday, focusedId }: { tasks: Task[]; motion: boolean; justCompletedId: string | null; expanded: boolean; setExpanded: (open: boolean) => void; todayOpen: boolean; onToggleToday: () => void; focusedId: string | null }) {
  const { doneToday, doneEarlier } = doneLists(tasks)
  const mostRecentId = justCompletedId && doneToday.some((t) => t.id === justCompletedId) ? justCompletedId : null

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ position: 'relative', marginTop: 16 }}>
        {/* Effects 1a (WB-1) — petal fall over the Done view. These were hand-placed statics;
            the recipe is an ambient drift of 3-5 petals while the view is open, on the token
            petalFall keyframe. Off entirely when the Effects toggle is off. */}
        {DONE_PETALS.map((p, i) => (
          <span
            key={i}
            aria-hidden
            className="tasks-done-petal"
            style={{
              position: 'absolute',
              right: p.right,
              top: p.top,
              width: p.w,
              height: p.h,
              borderRadius: '70% 30% 60% 40%',
              opacity: p.opacity,
              pointerEvents: 'none',
              ...(motion
                ? { animation: `petalFall ${p.dur}s linear ${p.delay}s infinite` }
                : { transform: `rotate(${p.rest}deg)` }),
            }}
          />
        ))}

        {doneToday.length > 0 && (
          <TaskGroupCard name="Today" summary={doneToday.length} open={todayOpen} onToggle={onToggleToday}>
            {doneToday.map((t, i) => (
              <TaskRow key={t.id} task={t} border={i < doneToday.length - 1} justCompletedId={mostRecentId} highlighted={t.id === focusedId} />
            ))}
          </TaskGroupCard>
        )}
        {doneToday.length === 0 && doneEarlier.length === 0 && (
          <div className="kf-help" style={{ padding: '8px 2px' }}>Nothing finished yet today.</div>
        )}

        {doneEarlier.length > 0 && (
          <TaskGroupCard name="Earlier this week" summary={doneEarlier.length} open={expanded} onToggle={() => setExpanded(!expanded)}>
              {doneEarlier.map((t, i) => (
                <TaskRow key={t.id} task={t} border={i < doneEarlier.length - 1} highlighted={t.id === focusedId} />
              ))}
          </TaskGroupCard>
        )}
      </div>

      <div className="tasks-done-footer tasks-meta">
        <span>Completed tasks appear here for 30 days.</span>
        <button type="button" className="tasks-rail-action" onKeyDown={keepButtonActivation} onClick={() => setExpanded(false)}>Clear view</button>
      </div>
    </div>
  )
}

export function TasksPage() {
  const { data: domains = [] } = useDomains()
  const { data: projects = [] } = useProjects()
  const { data: areas = [] } = useAreas()
  const { data: smartLists = [] } = useSmartLists()
  const tasksQuery = useTasks()
  useCalendarRows() // Time Slots (0073): rows read a slot's name from this cache ("in Code block · 10:00")
  const { data: tasks = [] } = tasksQuery
  // MK States: rows while they come; offline and never loaded, say so; a failed load, Retry.
  const tasksState = listState(tasksQuery, useOnline())
  const listFade = useWasLoading(tasksState === 'loading') ? 'kf-fade' : undefined // T15: rows after the skeleton fade in
  // J-18: an import that exploded a repeating task into copies buried Kai's real tasks for weeks;
  // the tidy tool existed but lived three clicks deep in Settings. Point at it when it's needed.
  const dupeClusters = useMemo(() => findDuplicateClusters(tasks), [tasks])
  const [searchParams, setSearchParams] = useSearchParams()
  const openTask = useOpenTask()
  const rawList = searchParams.get('list')
  // R4-3 (2026-07-20 audit): SearchOverlay deep-links here as /tasks?focus=<id>, but this
  // page never read the param, so a clicked result landed on an unhighlighted list.
  const focusId = searchParams.get('focus')
  // Kai 2026-07-21: a deep-linked task on another tab (someday/done/upcoming) never scrolled
  // because its row was not rendered. Hop to its tab once, keeping the focus param.
  const tabSwitched = useRef(false)
  useEffect(() => {
    if (!focusId || tabSwitched.current) return
    const t = tasks.find((x) => x.id === focusId)
    if (!t) return
    if (t.parent_task_id) useSubtaskUi.getState().show(t.parent_task_id) // a search jump to a folded subtask
    // Punch 27: undated (or this-month-dated) tasks render on no other tab — All is the
    // one place a focus deep link can always find them.
    const target =
      t.status === 'done' ? 'done'
      : t.someday ? 'someday'
      : isSnoozed(t, now) ? 'snoozed'
      : filterByList([t], 'today', now).length > 0 ? 'today'
      : filterByList([t], 'upcoming', now).length > 0 ? 'upcoming'
      : 'all'
    if (target !== activeTab) {
      tabSwitched.current = true
      const p = new URLSearchParams(searchParams)
      p.set('list', target)
      setSearchParams(p, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, tasks])
  const list = parseList(rawList)
  // `?list=<id>` of a smart list (0081): its saved filter instead of a tab's.
  const smart = smartLists.find((l) => l.id === rawList)
  const activeTab = tabOf(rawList, list)
  const motion = useMotionEnabled()
  const goalTaskId = useMemo(() => goalIdOf(tasks, legacyGoalId(), cachedStarEvents()), [tasks])

  const now = new Date()

  // Completing a task is instant (real write, no delay) — this just keeps the row visible
  // in its group a beat longer so the check/petal animation (Motion 3b/5a, Tasks 2a) has
  // somewhere to play before the row actually leaves the list.
  const [justCompletedId, setJustCompletedId] = useState<string | null>(null)
  // Rows in that grace window → the Top-3 flag each had when checked. Polish F2a: completing
  // clears top3, and the grace row only put `status` back — so it re-rendered as a plain row the
  // moment it was checked: no Top-3 bloom or glow, ☆ instead of ★, no ✶ Goal, and the live petal
  // (`checking && task.top3`) never rendered. A Top-3 task not due today even left the Today tab
  // at once (its list keeps it by top3). The grace row now keeps the flag it had.
  // T2: the shared hold (lib/motion useCompletingRows) — the grace, the exit and the Undo's way back.
  const { rows: completing, hold: holdRow, keep: keepRow } = useCompletingRows<boolean>()
  // Effects 4 "Day complete" — the last today task's check releases a 5-petal burst and a
  // hand banner. Fires once per calendar day, ever (localStorage gate).
  const [dayComplete, setDayComplete] = useState(false)
  // Punch 6 (Polish D): a single check toasts "Done" with Undo; `toast: false` is the bulk path,
  // which puts up one toast for the whole selection instead.
  function handleRowComplete(task: Task, { toast = true }: { toast?: boolean } = {}): CompletionUndo {
    const undo = toast ? completeTaskWithUndo(task, () => keepRow(task.id)) : completeTask(task)
    setJustCompletedId(task.id)
    if (!motion) return undo
    const todayOpen = filterByList(tasks, 'today', now).filter((t) => t.status === 'todo')
    // The one once-a-day gate, shared with Today (today/dayComplete) — not a second key of our own.
    if (todayOpen.some((t) => t.id === task.id) && todayOpen.every((t) => t.id === task.id) && claimDayComplete()) {
      setDayComplete(true)
      window.setTimeout(() => setDayComplete(false), 400 + DAY_DONE_DWELL_MS) // rises 400ms, dwells
    }
    // Motion 3e (WB-1) — the 650ms grace exists so the 3b check sequence can play; then the shared
    // exit: slide, collapse, and the row leaves the list.
    holdRow(task.id, task.top3)
    return undo
  }
  // Polish F2a: a second click on a just-checked row (still in its grace window) reopens it —
  // the row stays in its group instead of sliding out, and the toast's Undo checks it again.
  function handleRowReopen(task: Task) {
    keepRow(task.id)
    reopenTaskWithUndo(task)
  }
  const displayTasks = useMemo(
    () =>
      completing.size === 0
        ? tasks
        : tasks.map((t) => {
            const top3 = completing.get(t.id)
            return top3 === undefined ? t : { ...t, status: 'todo' as const, top3 }
          }),
    [tasks, completing],
  )

  const [domainChip, setDomainChip] = useState<string | null>(null)
  // Kai 2026-10-06: a domain chip's right-click is the domain's own menu (rename in place, colour, …).
  const [renamingChip, setRenamingChip] = useState<string | null>(null)
  const chipMenu = useDomainMenu(domains, setRenamingChip)

  const filteredBase = smart ? smartTasks(displayTasks, smart.filter, projects, areas, now) : filterByList(displayTasks, list, now)
  const [labelFilter, setLabelFilter] = useState<string | null>(null)
  // P7e A9: ⌘K's label jump lands as ?label=<name>. Taken into the filter, then dropped from the
  // address, so the next jump (even to the same label, even from this page) applies again.
  const labelParam = searchParams.get('label')
  useEffect(() => {
    if (labelParam === null) return
    setLabelFilter(labelParam)
    const p = new URLSearchParams(searchParams)
    p.delete('label')
    setSearchParams(p, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelParam])
  const chipsKeep = (t: Task) => (!domainChip || effectiveDomainId(t, projects, areas) === domainChip) && (!labelFilter || !!t.labels?.includes(labelFilter))
  const filtered = filteredBase.filter(chipsKeep)
  // A smart list that shows done tasks lists them last, newest first (groupTasks takes open ones only).
  const smartDone = smart?.filter.show_done ? filtered.filter((t) => t.status === 'done').sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')) : []
  const [editor, setEditor] = useState<SmartListRow | 'new' | null>(null)
  const [sort, setSort] = useState<SortKey>('smart')
  // Subtasks A: a subtask whose parent is listed here sits nested under it (./SubtaskNest), not in a group.
  const drawnParents = new Set(filtered.filter((t) => !t.parent_task_id).map((t) => t.id))
  const groups = applySort(groupTasks(nestOut(filtered, drawnParents), now), sort)
  const [folds, setFolds] = useState<{ list: string | null; focus: string | null; open: Partial<Record<string, boolean>> }>(
    { list: rawList, focus: focusId, open: {} },
  )
  if (folds.list !== rawList || folds.focus !== focusId) {
    setFolds({ list: rawList, focus: focusId, open: {} })
  }
  const focusedParent = focusId ? tasks.find((task) => task.id === focusId)?.parent_task_id : null
  const includesFocus = (rows: Task[]) => rows.some(({ id }) => id === focusId || id === focusedParent)
  const updateFold = (key: string, open: boolean) => setFolds((prev) => ({ ...prev, open: { ...prev.open, [key]: open } }))
  const groupIsOpen = (group: TaskGroup) => folds.open[group.key] ?? (includesFocus(group.tasks) || activeTab !== 'today' || group.key !== 'week')
  // U-7: 411 rows rendered at once made a 31,000px page (6,196 nodes). Each group shows its first
  // GROUP_CAP rows until "Show N more"; a deep-linked ?focus= row opens its group. Keyboard moves,
  // select-all and bulk actions work on the rows you can see.
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set())
  const shownTasks = (g: TaskGroup) =>
    openGroups.has(g.key) || includesFocus(g.tasks) ? g.tasks : g.tasks.slice(0, GROUP_CAP)
  const flatTasks = groups.filter(groupIsOpen).flatMap(shownTasks)

  const doneTodayCount = tasks.filter((t) => t.status === 'done' && isToday(t.completed_at)).length
  const doneTodayTasks = displayTasks.filter((t) => t.status === 'done' && isToday(t.completed_at))

  const todayCount = filterByList(displayTasks, 'today', now).length
  const weekCount = filterByList(displayTasks, 'week', now).length
  const monthCount = filterByList(displayTasks, 'month', now).length
  const overdueCount = filterByList(displayTasks, 'overdue', now).length
  const upcomingCount = filterByList(displayTasks, 'upcoming', now).length
  const somedayCount = filterByList(displayTasks, 'someday', now).length
  const snoozedCount = filterByList(displayTasks, 'snoozed', now).length
  const doneCount = tasks.filter((t) => t.status === 'done').length
  const allCount = filterByList(displayTasks, 'all', now).length
  const counts: Record<Tab, number> = {
    today: todayCount, week: weekCount, month: monthCount, overdue: overdueCount,
    upcoming: upcomingCount, someday: somedayCount, snoozed: snoozedCount, done: doneCount, all: allCount,
  }
  const viewOptions: TaskViewOption[] = (Object.keys(VIEW_NAMES) as Tab[])
    .filter((view) => view !== 'snoozed' || snoozedCount > 0 || activeTab === 'snoozed')
    .map((view) => ({ value: view as string, label: VIEW_NAMES[view], count: counts[view] }))
    .concat(smartLists.map(({ id, name, filter }) => ({
      value: id, label: name, count: openCount(smartTasks(displayTasks, filter, projects, areas, now)),
    })))
  const labels = labelOptions(tasks)

  const [kbProjectId, setKbProjectId] = useState<string | null>(null)
  // L (Overlays.dc.html "Label picker · keyboard L"): the focused row, or every selected one.
  const [kbLabelIds, setKbLabelIds] = useState<string[] | null>(null)
  const [manageLabelsAt, setManageLabelsAt] = useState<{ x: number; y: number } | null>(null)
  const kbProjectTask = kbProjectId ? flatTasks.find((t) => t.id === kbProjectId) : null

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const selectedTasks = tasks.filter((t) => selected.has(t.id))
  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }
  function clearSelection() {
    setSelected(new Set())
  }
  useEscapeStack(selected.size > 0, clearSelection)

  // Punch 19 (as on Today): a click on empty page space clears the selection; a click on a row, the
  // bulk bar, a menu / popover, or an overlay keeps it. Document-level, so the shell counts as empty.
  const hasSelection = selected.size > 0
  useEffect(() => {
    if (!hasSelection) return
    function onDocClick(e: MouseEvent) {
      const t = e.target as Element | null
      if (t?.closest('[id^="task-"], [role="toolbar"], [role="menu"], [role="dialog"], .kf-overlay-card, .kf-overlay-scrim')) return
      setSelected(new Set())
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [hasSelection])

  const [bulkSchedulePos, setBulkSchedulePos] = useState<{ x: number; y: number } | null>(null)
  const [bulkProjectPos, setBulkProjectPos] = useState<{ x: number; y: number } | null>(null)

  function bulkComplete() {
    const undos = selectedTasks.map((t) => handleRowComplete(t, { toast: false }))
    toastUndo(`${selectedTasks.length} task${selectedTasks.length === 1 ? '' : 's'} completed.`, () =>
      undos.forEach((u) => {
        undoCompletion(u)
        keepRow(u.before.id)
      }),
    )
    clearSelection()
  }
  function bulkTomorrow() {
    moveToTomorrowWithUndo(selectedTasks)
    clearSelection()
  }
  // Kai 2026-10-07: every bulk action is an Undo toast (no plain "N tasks moved." notices).
  function bulkSchedule(iso: string, timed?: boolean) {
    rescheduleTasksWithUndo(selectedTasks, iso, { timed })
    clearSelection()
  }
  function bulkMove(to: MoveTarget) {
    moveTasksWithUndo(selectedTasks, to)
    clearSelection()
  }
  function bulkSomeday() {
    somedayTasksWithUndo(selectedTasks)
    clearSelection()
  }
  // Flow Audit §4: delete = Trash + Undo, no confirm (only Trash's Delete forever confirms).
  function bulkDelete() {
    deleteTasksWithUndo(selectedTasks)
    clearSelection()
  }
  function bulkTop3() {
    toggleTop3ManyWithUndo(selectedTasks)
    clearSelection()
  }
  function bulkDuplicate() {
    duplicateTasksWithUndo(selectedTasks)
    clearSelection()
  }
  function bulkSnooze(iso: string) {
    snoozeTasksWithUndo(selectedTasks, iso)
    clearSelection()
  }

  // Motion 2c/2d: a row picks up — with the rest of the selection when it's part of one — and files
  // onto the sidebar's Today / Someday or the rail's areas and projects (./fileDrop; the ⋯ menu's
  // Plan and Move to… are the same actions by tap and key).
  function dragLoad(t: Task): DragLoad<FileSpot> {
    const ids = selected.has(t.id) && selected.size > 1 ? [t.id, ...selectedTasks.filter((x) => x.id !== t.id).map((x) => x.id)] : [t.id]
    const lifted = () => ids.flatMap((id) => tasks.filter((x) => x.id === id))
    return {
      ids,
      label: t.title,
      verdict: (spot) => taskVerdict(lifted(), spot),
      drop: (spot) => {
        dropTasks(lifted(), spot)
        if (ids.length > 1) clearSelection()
      },
    }
  }

  const bulkActions: BulkActions | undefined =
    selected.size > 1
      ? { count: selected.size, onTomorrow: bulkTomorrow, onSomeday: bulkSomeday, onSchedule: bulkSchedule, onMove: bulkMove, onDelete: bulkDelete, onTop3: bulkTop3, onDuplicate: bulkDuplicate, onSnooze: bulkSnooze }
      : undefined

  // P7e A18: D Plan…, ! Priority, = Duration, S Someday, H goal, F focus; the bulk bar's Priority / Labels.
  const verbs = useListVerbs(bulkActions)
  // ⇧F / ⇧S open the same Label and Sort controls as a click.
  const pressTool = (name: string) => () => {
    const el = document.querySelector<HTMLElement>(`[aria-label="${name}"]`)
    el?.focus()
    el?.click()
  }
  const bindings = buildListBindings({
    ...verbs.actions,
    // Pressing the complete key again on a just-checked row reopens it, like a second click.
    complete: (t) => (checkAction(t.status === 'done', completing.has(t.id)) === 'reopen' ? handleRowReopen(t) : handleRowComplete(t)),
    open: (t) => openTask(t.id), // F3 punch 29: Enter opens detail
    today: (t) => planWithUndo(t, todayFor(t)), // the Plan menu's Today: keeps the task's time
    tomorrow: (t) => moveToTomorrowWithUndo([t]),
    nextWeek: (t) => planWithUndo(t, scheduleNextWeek()),
    top3: (t) => toggleTop3(t),
    project: (t) => setKbProjectId(t.id),
    labels: (t) => setKbLabelIds([t.id]),
    toggleSelect: (t) => toggleSelected(t.id),
    delete: (t) => deleteTasksWithUndo([t]),
    filter: pressTool('Label filter'),
    sort: pressTool('Sort order'),
  }, {
    ...verbs.bulk,
    someday: () => bulkSomeday(),
    // Kai 2026-10-12: with rows selected, a key acts on the selection (T was dead after a mouse select).
    complete: () => bulkComplete(),
    today: () => bulkSchedule(scheduleToday()),
    tomorrow: () => bulkTomorrow(),
    nextWeek: () => bulkSchedule(scheduleNextWeek()),
    top3: () => bulkTop3(),
    labels: (ts) => setKbLabelIds(ts.map((t) => t.id)),
    delete: () => bulkDelete(),
  })
  // Done has its own keys: the rows it shows, and only what a done task can take (e/Space reopens,
  // Enter opens, # deletes) — there's no selection or bulk bar there.
  const isDone = activeTab === 'done'
  const [doneExpanded, setDoneExpanded] = useState(false)
  const doneTodayOpen = folds.open['done-view-today'] ?? true
  const { doneToday, doneEarlier } = useMemo(() => doneLists(displayTasks), [displayTasks])
  const doneEarlierOpen = folds.open['done-view-earlier'] ?? (doneExpanded || includesFocus(doneEarlier))
  const doneRows = [...(doneTodayOpen ? doneToday : []), ...(doneEarlierOpen ? doneEarlier : [])]
  useDeepLinkScroll(focusId, isDone ? doneRows : flatTasks)
  const doneBindings = useMemo(
    () =>
      buildListBindings({ complete: (t) => handleRowReopen(t), open: (t) => openTask(t.id), delete: (t) => deleteTasksWithUndo([t]) })
        .map((b) => (b.label === 'Complete' ? { ...b, label: 'Reopen' } : b)), // the cheatsheet says what it does here
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openTask],
  )
  const { focusedId: kbFocusedId } = useListKeys(isDone ? doneRows : flatTasks, isDone ? doneBindings : bindings, {
    active: !kbProjectId && !kbLabelIds && !verbs.picking,
    sectionLabel: isDone ? 'Done' : 'Lists',
    onSelectAll: isDone ? undefined : () => setSelected(new Set(flatTasks.map((t) => t.id))),
    selected: isDone ? undefined : selectedTasks,
    // ⌘/Ctrl+↑/↓ (p7e A22): within its group, while the list shows its own order (Sort · Smart).
    reorder: isDone || sort !== 'smart' ? undefined : (rows, dir) => flipRows(() => void moveInListWithUndo(groups.map((g) => g.tasks), rows, dir)), // T13
  })

  const isSomeday = activeTab === 'someday'
  const isSnoozedTab = activeTab === 'snoozed'
  const singleCol = isSomeday || isDone || isSnoozedTab
  const [more, setMore] = useState(false)
  const [organize, setOrganize] = useState(false)
  const railRef = useRef<HTMLDivElement>(null)
  const [previewList, setPreviewList] = useState<string | null>(null)
  const view = smart?.id ?? activeTab ?? ''
  const viewName = smart?.name ?? (activeTab ? VIEW_NAMES[activeTab] : 'Tasks')
  const placeName = (id: string) => (domains.find((d) => d.id === id) ?? areas.find((a) => a.id === id) ?? projects.find((p) => p.id === id))?.name
  const caption = smart ? describeFilter(smart.filter, placeName)
    : isSnoozedTab ? 'Snoozed tasks return on their own. Choose Unsnooze to bring one back now.'
    : null
  const taskCount = filtered.filter((t) => t.status === 'todo').length
  const minutes = minutesLabel(groups.reduce((sum, group) => sum + group.totalMinutes, 0))
  const summary = `${smart ? 'Smart list' : 'Tasks'} · ${isDone ? `${doneTodayCount} done today` : `${taskCount} open${minutes ? ` · ${minutes}` : ''}`}`
  const flower = `${A}/${isDone ? 'cherry/fallen' : isSomeday ? 'clover/resting' : `cherry/${cherryStage(allCount, doneTodayCount)}`}.png`
  const todayKey = cairoDateKey(now)
  const domainName = domains.find((d) => d.id === domainChip)?.name

  function moveOverdue(stale: Task[]) {
    const undos = stale.map((task) => rescheduleDue(task, todayFor(task, now)))
    setPreviewList(null)
    toastUndo(`${stale.length} overdue task${stale.length === 1 ? '' : 's'} moved to today.`, () => undos.forEach((undo) => undo()))
  }

  return (
    <div className="tasks-page">
      <div className="tasks-grid" data-organize={(!singleCol && organize) || undefined} data-single-column={singleCol || undefined}>
        <div className="kf-bulk-anchor tasks-main">
          <TaskViewControls
            active={view}
            name={viewName}
            options={viewOptions}
            summary={summary}
            flower={flower}
            onView={(value) => { setPreviewList(null); setSearchParams({ list: value }) }}
            sort={sort}
            onSort={setSort}
            labels={labels}
            label={labelFilter}
            onLabel={setLabelFilter}
            onManageLabels={setManageLabelsAt}
            more={more}
            onMore={() => setMore(!more)}
          />
          {caption && <div className="kf-help tasks-caption">{caption}</div>}
          {dupeClusters.length > 0 && (
            <Link to="/settings/import" className="kf-link-terra tasks-duplicate">
              {dupeClusters.length === 1
                ? `“${dupeClusters[0].title}” appears ${dupeClusters[0].tasks.length} times`
                : `${dupeClusters.length} tasks have copies`}. Review duplicates
            </Link>
          )}
          <Collapse open={more} id="tasks-more-controls">
            <div className="tasks-more-panel" onKeyDown={keepButtonActivation}>
              <div className="tasks-more-actions">
                <Link to="/perennials" className="tasks-tool"><Icon name="repeat" size={14} />Repeating</Link>
                {!singleCol && (
                  <>
                    <button type="button" className="tasks-tool" aria-expanded={organize} aria-controls="tasks-organize" onClick={() => {
                      setOrganize(!organize)
                      if (!organize) requestAnimationFrame(() => railRef.current?.focus())
                    }}>
                      Organize
                    </button>
                    <button type="button" className="tasks-tool" onClick={() => setEditor(smart ?? 'new')}>
                      {smart ? 'Edit smart list' : '＋ Save as smart list'}
                    </button>
                  </>
                )}
                {!isDone && !isSomeday && <span className="tasks-head-capture"><CaptureCta /></span>}
              </div>
              {!singleCol && domains.length > 0 && (
                <div className="tasks-domain-chips" role="group" aria-label="Domain filter">
                  <button type="button" className="kf-chip kf-chip--filter tasks-domain-chip" onClick={() => setDomainChip(null)} aria-pressed={!domainChip}>All</button>
                  {domains.map((domain) => renamingChip === domain.id ? (
                    <RenameField key={domain.id} value={domain.name} ariaLabel="Domain name" onDone={(next) => {
                      setRenamingChip(null)
                      if (next && next !== domain.name) renameDomain(domain, next)
                    }} />
                  ) : (
                    <button
                      key={domain.id}
                      type="button"
                      className="kf-chip kf-chip--filter tasks-domain-chip"
                      onClick={() => setDomainChip(domain.id)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        chipMenu.open(domain.id, { x: e.clientX, y: e.clientY })
                      }}
                      aria-pressed={domainChip === domain.id}
                    >
                      {domain.name}
                    </button>
                  ))}
                  {chipMenu.node}
                </div>
              )}
              {!singleCol && <p className="tr-mobile-only tasks-meta">Swipe right for tomorrow. Swipe left to delete. Hold to select.</p>}
            </div>
          </Collapse>
          {!singleCol && domainName && <p className="tasks-meta tasks-caption">Domain: {domainName}</p>}
          <TaskQuickAdd hidden={singleCol} today={activeTab === 'today'} domains={domains} projects={projects} now={now} motion={motion} />
          {activeTab === 'overdue' && overdueCount > 0 && !groups.some((group) => group.key === 'overdue') && (
            <Button variant="secondary" className="tasks-overdue-action" onKeyDown={keepButtonActivation} onClick={() => moveOverdue(filterByList(displayTasks, 'overdue', now))}>
              Reschedule all to today
            </Button>
          )}
        {/* Effects 4 — banner rises 400ms, dwells 3s; petals ride the token petalFall (900ms) */}
        {dayComplete && (
          <div style={{ position: 'relative', marginTop: 18 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className="tr-petal tr-burst" style={{ left: `${16 + i * 17}%`, top: 0, animationDelay: `${i * 60}ms` }} />
            ))}
            <div style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-medium)', color: 'var(--acc-gold)', textAlign: 'center', animation: 'entryFadeUp 400ms var(--ease-out) both' }}>
              All done. The garden can rest. ✿
            </div>
          </div>
        )}
        {tasksState === 'loading' ? (
          <Skeleton />
        ) : tasksState === 'away' ? (
          <div style={{ marginTop: 22 }}><OfflineChip>Offline. Your tasks will be here when you’re back online.</OfflineChip></div>
        ) : tasksState === 'resting' ? (
          <div style={{ marginTop: 22 }}><ErrorCard message="Couldn’t load your tasks." onRetry={() => void tasksQuery.refetch()} /></div>
        ) : isDone ? (
          <DoneView
            tasks={displayTasks}
            motion={motion}
            justCompletedId={justCompletedId}
            expanded={doneEarlierOpen}
            setExpanded={(open) => { setDoneExpanded(open); updateFold('done-view-earlier', open) }}
            todayOpen={doneTodayOpen}
            onToggleToday={() => updateFold('done-view-today', !doneTodayOpen)}
            focusedId={kbFocusedId ?? focusId}
          />
        ) : (
        <div className={listFade} style={{ paddingTop: isSomeday ? 16 : 0 }}>
          {groups.length === 0 && smartDone.length === 0 ? (
            // States t1 rule — the surface's own flower as seed + one hand line (the quick-add above is the one action)
            <div style={{ margin: '28px 0 0', textAlign: 'center' }}>
              <img src={isSomeday ? `${A}/clover/resting.png` : `${A}/cherry/bud.png`} alt="" style={{ height: 44, margin: '0 auto', display: 'block', filter: 'var(--shadow-drop-sm)', opacity: 0.9 }} />
              <p className="kf-help" style={{ margin: '10px 0 0' }}>
                {isSomeday ? 'Nothing parked for someday.' : smart ? 'Nothing matches this list right now.' : isSnoozedTab ? 'Nothing snoozed.' : 'Nothing here. Type one above, or press ⌘K and just say what\'s on your mind.'}
              </p>
            </div>
          ) : (
            groups.map((group) => {
              const open = groupIsOpen(group)
              const overdue = group.key === 'overdue'
              const time = minutesLabel(group.totalMinutes)
              const scheduled = group.key === 'today' ? group.tasks.filter((t) => t.scheduled_start && cairoDateKey(new Date(t.scheduled_start)) === todayKey).length : 0
              const preview = overdue && previewList === view
              const stale = overdue
                ? activeTab === 'overdue'
                  ? filterByList(displayTasks, 'overdue', now)
                  : filterByList(filtered, 'overdue', now).filter((t) => !t.scheduled_start || cairoDateKey(new Date(t.scheduled_start)) !== todayKey)
                : []
              return (
                <TaskGroupCard
                  key={group.key}
                  name={group.label}
                  summary={<>{group.tasks.length}{time && ` · ${time}`}{scheduled > 0 && <span className="tasks-calendar-count"> · {scheduled} on calendar</span>}</>}
                  open={open}
                  onToggle={() => updateFold(group.key, !open)}
                  overdue={overdue}
                  action={stale.length > 0 && (
                    <button
                      type="button"
                      className="tasks-tool tasks-overdue-action"
                      aria-expanded={preview && open}
                      aria-label="Move to today"
                      onKeyDown={keepButtonActivation}
                      onClick={() => {
                        setPreviewList(preview && open ? null : view)
                        updateFold(group.key, true)
                      }}
                    >
                      Move to today
                    </button>
                  )}
                >
                  {preview && (
                    <div className="tasks-overdue-preview">
                      <span className="tasks-meta">Move {stale.length} overdue {stale.length === 1 ? 'task' : 'tasks'} to today?</span>
                      <Button
                        variant="secondary"
                        className="tasks-overdue-action"
                        onKeyDown={keepButtonActivation}
                        onClick={() => moveOverdue(stale)}
                      >
                        {activeTab === 'overdue' ? 'Reschedule all to today' : 'Move to today'}
                      </Button>
                    </div>
                  )}
                  {shownTasks(group).map((t, i) => (
                    <DragRow key={t.id} id={t.id} load={dragLoad(t)} className={motion && !focusId ? 'kf-stagger-item' : undefined} style={motion && !focusId ? staggerDelay(i) : undefined}>
                      <TaskRow
                        task={t}
                        highlighted={t.id === kbFocusedId || t.id === focusId}
                        selected={selected.has(t.id)}
                        onToggleSelect={() => toggleSelected(t.id)}
                        selecting={selected.size > 0}
                        bulk={bulkActions}
                        goalTaskId={goalTaskId}
                        justCompletedId={justCompletedId}
                        onComplete={handleRowComplete}
                        onReopen={handleRowReopen}
                      />
                    </DragRow>
                  ))}
                  {shownTasks(group).length < group.tasks.length && (
                    <button
                      type="button"
                      className="kf-link-terra tasks-show-more"
                      onKeyDown={keepButtonActivation}
                      onClick={() => setOpenGroups((prev) => new Set(prev).add(group.key))}
                    >
                      Show {group.tasks.length - shownTasks(group).length} more
                    </button>
                  )}
                </TaskGroupCard>
              )
            })
          )}

          {smartDone.length > 0 && (
            <TaskGroupCard name="Done" summary={smartDone.length} open={folds.open['smart-done'] ?? true} onToggle={() => updateFold('smart-done', !(folds.open['smart-done'] ?? true))}>
              {(includesFocus(smartDone) ? smartDone : smartDone.slice(0, GROUP_CAP)).map((t, i, shown) => (
                <TaskRow key={t.id} task={t} border={i < shown.length - 1} justCompletedId={justCompletedId} highlighted={t.id === focusId} />
              ))}
            </TaskGroupCard>
          )}

          {activeTab === 'today' && doneTodayTasks.length > 0 && (
            <TaskGroupCard name="Done today" summary={doneTodayTasks.length} open={folds.open['done-today'] ?? true} onToggle={() => updateFold('done-today', !(folds.open['done-today'] ?? true))}>
              {doneTodayTasks.map((t, i) => (
                <TaskRow key={t.id} task={t} border={i < doneTodayTasks.length - 1} justCompletedId={justCompletedId} />
              ))}
            </TaskGroupCard>
          )}

          {isSomeday && (
            <div className="kf-help" style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line-dashed)' }}>
              Move a task out of Someday whenever you’re ready.
            </div>
          )}
        </div>
        )}
        </div>

        {!singleCol && (
          <div id="tasks-organize" ref={railRef} className="tasks-rail" role="region" aria-label="Organize" tabIndex={-1}>
            <OrganizeRail domains={domains} projects={projects} areas={areas} tasks={displayTasks} />
          </div>
        )}
      </div>

      {kbProjectTask && (
        <MovePicker position={rowAnchor('task-', kbProjectTask.id)} current={placeKey(kbProjectTask)} onPick={(to) => moveTasksWithUndo([kbProjectTask], to)} onClose={() => setKbProjectId(null)} />
      )}

      {kbLabelIds && <LabelPicker taskIds={kbLabelIds} position={rowAnchor('task-', kbLabelIds[0])} onClose={() => setKbLabelIds(null)} />}
      {verbs.node}
      {editor && (
        <Suspense fallback={null}>
          <SmartListEditor
            list={editor === 'new' ? undefined : editor}
            seed={readFilter({ places: domainChip ? [domainChip] : undefined, labels: labelFilter ? [labelFilter] : undefined, when: activeTab ? TAB_WHEN[activeTab] : undefined })}
            onClose={() => setEditor(null)}
          />
        </Suspense>
      )}
      {manageLabelsAt && <LabelManagerOverlay at={manageLabelsAt} onClose={() => setManageLabelsAt(null)} />}

      {!isDone && selected.size > 0 && (
        <BulkBar
          count={selected.size}
          onComplete={bulkComplete}
          onTomorrow={bulkTomorrow}
          onSchedule={(e) => setBulkSchedulePos({ x: e.clientX, y: e.clientY })}
          onMoveToProject={(e) => setBulkProjectPos({ x: e.clientX, y: e.clientY })}
          onTop3={bulkTop3}
          onPriority={(e) => verbs.open(selectedTasks, 'priority', { x: e.clientX, y: e.clientY })}
          onLabels={(e) => verbs.open(selectedTasks, 'labels', { x: e.clientX, y: e.clientY })}
          onDuplicate={bulkDuplicate}
          onSnooze={(e) => verbs.open(selectedTasks, 'snooze', { x: e.clientX, y: e.clientY })}
          onDelete={bulkDelete}
          onClear={clearSelection}
          onSelectAll={() => setSelected(new Set(flatTasks.map((t) => t.id)))}
        />
      )}
      {bulkSchedulePos && selectedTasks.length > 0 && (
        <PlanMenu task={selectedTasks[0]} bulkCount={selectedTasks.length} position={bulkSchedulePos} onClose={() => setBulkSchedulePos(null)} actions={{ schedule: bulkSchedule, tomorrow: bulkTomorrow, someday: bulkSomeday }} />
      )}
      {bulkProjectPos && <MovePicker position={bulkProjectPos} current={null} onPick={bulkMove} onClose={() => setBulkProjectPos(null)} />}
    </div>
  )
}
