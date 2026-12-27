import { growFromPress } from '../../components/dayMark/grow'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Float } from '../../components/Float'
import { captionInset } from '../../components/winBarGeometry'
import { Icon } from '../../components/Icon'
import { Button, Checkbox, Star } from '../../components/kit'
import { useEscapeStack } from '../../lib/overlayStack'
import { uiZoom } from '../../lib/uiScale'
import type { Task } from '../../lib/types'
import { deleteTasksWithUndo, toggleTaskWithUndo, toggleTop3, useTasks } from './api'
import { taskSearch, type TaskAnchor } from './openTask'
import { PhotoSource, SubtaskList, TaskMoreMenu, TaskProperties, anchorUnder, useTaskControls } from './TaskFields'
import { subtasksOf } from './subtasks'
import { useScopeAsk } from '../calendar/scopeQuestion'
import { useTaskDraft } from './useTaskDraft'
import './taskSheet.css'

// ── The desktop task detail popover (Overlays.dc.html "Task detail · Enter · expands"): a click on a
// task row opens it under the row with its title, notes, properties, subtasks and actions. Every
// edit writes at once (the same controls as the phone sheet, ./TaskFields); Esc or a click outside closes
// it, and nothing else does (Kai 2026-11-07: an action in it sent him back to the page — the list
// re-flowing under a write made the page scroller scroll, and a scroll closed the popover; it now
// follows its row instead); Enter (or Open full ↗) expands to the editor page, /tasks/:id. ──

const GAP = 6
const EDGE = 8

/** Where the popover sits (layout px): under the row, its left edge past the row's checkbox; over the
 * row when there's no room below. The small confirmation prompts stay clear of the row. The editor
 * can overlap it to use the full viewport height. */
export function placeUnderRow(row: { left: number; top: number; bottom: number }, size: { width: number; height: number }, view: { width: number; height: number; top?: number }, allowOverlap = false): { left: number; top: number; maxHeight: number } {
  const left = Math.max(EDGE, Math.min(row.left + 28, view.width - size.width - EDGE))
  const topEdge = EDGE + (view.top ?? 0)
  const roomBelow = view.height - EDGE - (row.bottom + GAP)
  const roomAbove = row.top - GAP - topEdge
  if (allowOverlap) {
    const maxHeight = Math.max(0, view.height - EDGE - topEdge)
    const height = Math.min(size.height, maxHeight)
    if (row.bottom + GAP >= topEdge && height <= roomBelow) return { left, top: row.bottom + GAP, maxHeight }
    if (row.top - GAP <= view.height - EDGE && height <= roomAbove) return { left, top: row.top - GAP - height, maxHeight }
    const preferredTop = roomBelow >= roomAbove ? row.bottom + GAP : row.top - GAP - height
    return { left, top: Math.max(topEdge, Math.min(preferredTop, view.height - EDGE - height)), maxHeight }
  }
  if (size.height <= roomBelow || roomBelow >= roomAbove) return { left, top: row.bottom + GAP, maxHeight: Math.max(roomBelow, 120) }
  return { left, top: Math.max(topEdge, row.top - GAP - size.height), maxHeight: roomAbove }
}

export function TaskPopover({ id, anchor }: { id: string; anchor: TaskAnchor }) {
  const navigate = useNavigate()
  const tasksQuery = useTasks()
  const task = tasksQuery.data?.find((t) => t.id === id)
  const ref = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  const commit = useRef<() => void>(() => {})
  // The row's last place: a write can move the row to another group, or take it off the page — the
  // popover then stays where it was.
  const rowRect = useRef(anchor.rect)
  const [, onMoved] = useReducer((n: number) => n + 1, 0)

  /** Leaves `?task=` (replace: openTask didn't push) — after the typed fields have written. */
  const close = () => {
    commit.current()
    void navigate({ pathname: window.location.pathname, search: taskSearch(null) }, { replace: true })
    if (anchor.el instanceof HTMLElement && anchor.el.isConnected) anchor.el.focus({ preventScroll: true })
  }
  const expand = () => {
    commit.current()
    void navigate({ pathname: window.location.pathname, search: taskSearch(null) }, { replace: true })
    void navigate(`/tasks/${id}`)
  }
  const closeRef = useRef(close)
  closeRef.current = close
  useEscapeStack(true, close)

  useEffect(() => growFromPress(ref.current, 320), []) // Bubbly / Glass: out of the row
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    const resize = new ResizeObserver(onMoved)
    if (contentRef.current) resize.observe(contentRef.current)
    const inside = (t: EventTarget | null) => t instanceof Node && (!!ref.current?.contains(t) || anchor.el.contains(t))
    const onDown = (e: MouseEvent) => {
      // "Edit repeating task" sits over the card: answering it isn't a click away from the card.
      if (!inside(e.target) && !useScopeAsk.getState().queue.length) closeRef.current()
    }
    // A scroll behind (or a resize) moves the row the popover hangs off: it follows, it doesn't close.
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) onMoved()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onMoved)
    return () => {
      resize.disconnect()
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onMoved)
    }
  }, [anchor.el])

  // Placed from its measured size before paint (rects are visual px, `fixed` offsets layout px). The
  // height is the content's own (scrollHeight + border), so a capped popover doesn't re-place itself.
  useLayoutEffect(() => { // eslint-disable-line react-hooks/exhaustive-deps -- re-measured every render; an unchanged place bails out
    const el = ref.current
    if (!el) return
    const z = uiZoom()
    if (anchor.el.isConnected) rowRect.current = anchor.el.getBoundingClientRect()
    const row = { left: rowRect.current.left / z, top: rowRect.current.top / z, bottom: rowRect.current.bottom / z }
    // offsetWidth, not the rect: kf-pop's entrance scales the rect while it plays
    const view = { width: window.innerWidth / z, height: window.innerHeight / z, top: captionInset() }
    const next = placeUnderRow(row, { width: el.offsetWidth, height: el.scrollHeight + 2 }, view, true)
    setPos((p) => (p && p.left === next.left && p.top === next.top && p.maxHeight === next.maxHeight ? p : next))
  })

  return (
    <Float>
      <div
        ref={ref}
        role="dialog"
        aria-label={task ? `Task: ${task.title}` : 'Task'}
        tabIndex={-1}
        className="kf-pop tp-pop tp-task"
        style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0, maxHeight: pos?.maxHeight }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return // the overlay stack's
          e.stopPropagation() // the list's keys (j/k, 1/2/3, #) stay with the list
          if (e.key === 'Enter' && e.target === e.currentTarget) {
            e.preventDefault()
            expand()
          }
        }}
      >
        <div ref={contentRef}>
          {task ? (
            <Body key={id} task={task} subs={task.parent_task_id ? null : subtasksOf(tasksQuery.data ?? [], task.id)} commit={commit} onDelete={() => { close(); deleteTasksWithUndo([task]) }} onExpand={expand} onClose={close} />
          ) : tasksQuery.isPending ? (
            <div className="ts-skel" role="status" aria-label="Loading" aria-busy="true" style={{ paddingTop: 0 }}>
              <div><span style={{ width: 19, height: 19, borderRadius: 'var(--radius-check)', flex: 'none' }} /><span style={{ flex: 1, height: 17 }} /></div>
              <span style={{ width: '70%', height: 12 }} />
              <div><span className="is-pill" style={{ width: 80, height: 24 }} /><span className="is-pill" style={{ width: 64, height: 24 }} /></div>
            </div>
          ) : (
            <div className="tp-empty">
              This task was deleted on another device.
              <div className="tp-foot">
                <button type="button" className="tp-link" onClick={close}>Close</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Float>
  )
}

function Body({ task: t, subs, commit, onDelete, onExpand, onClose }: { task: Task; subs: Task[] | null; commit: { current: () => void }; onDelete: () => void; onExpand: () => void; onClose: () => void }) {
  const draft = useTaskDraft(t)
  const controls = useTaskControls(t)
  const [more, setMore] = useState<ReturnType<typeof anchorUnder> | null>(null)
  const done = t.status === 'done' || !!t.completed_at
  // The typed fields write when they're left — and when the popover goes, however it goes.
  commit.current = () => {
    draft.saveTitle()
    draft.saveNotes()
  }
  return (
    <>
      <div className="tp-head">
        <span className="ts-box">
          <Checkbox checked={done} size={19} label={t.title} onChange={() => toggleTaskWithUndo(t)} />
        </span>
        <textarea
          className={`tp-title${done ? ' is-done' : ''}`}
          rows={1}
          value={draft.title}
          aria-label="Title"
          onChange={(e) => draft.setTitle(e.target.value)}
          onBlur={draft.saveTitle}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            draft.saveTitle()
            e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus() // a second Enter expands
          }}
        />
        <Star on={t.top3} label={t.title} onChange={() => toggleTop3(t)} />
        <button type="button" className="tp-icon" aria-label="Close task" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <textarea className="tp-notes" value={draft.notes} placeholder="Add notes" aria-label="Notes" onChange={(e) => draft.setNotes(e.target.value)} onBlur={draft.saveNotes} />
      <TaskProperties task={t} controls={controls} onPickerOpen={() => setMore(null)} />
      <PhotoSource task={t} className="ts-next ts-photo" />
      {/* Subtasks A + C (Kai 2026-10-16): the popover has its subtasks — open full is no longer the way to add one. */}
      {subs && <SubtaskList subs={subs} draft={draft} edit={controls.edit} dense />}
      <div className="tp-foot">
        <span className="tp-autosave">Autosaves</span>
        <button type="button" className="tp-link" onClick={onExpand} title="Open full (Enter)">Open full ↗</button>
        <button
          type="button"
          className="tp-icon"
          aria-label={`More for "${t.title}"`}
          aria-haspopup="menu"
          aria-expanded={more !== null}
          onClick={(e) => { controls.closePicker(); setMore(anchorUnder(e)) }}
        >
          <Icon name="dots" size={18} />
        </button>
        <Button type="button" className="tp-complete" variant={done ? 'secondary' : 'cta'} onClick={() => toggleTaskWithUndo(t)}>
          {done ? 'Reopen' : 'Complete'}
        </Button>
      </div>
      {controls.menu}
      {more && <TaskMoreMenu task={t} at={more} edit={controls.edit} onClose={() => setMore(null)} onDelete={onDelete} />}
    </>
  )
}
