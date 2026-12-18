import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { BulkBar } from '../../components/BulkBar'
import { Button } from '../../components/kit'
import { useSelectAllKey } from '../../components/useListKeys'
import { useEscapeStack } from '../../lib/overlayStack'
import { toastUndo } from '../../lib/undo'
import type { Task } from '../../lib/types'
import { completeTask, undoCompletion, deleteTasksWithUndo, duplicateTasksWithUndo, moveTasksWithUndo, moveToTomorrowWithUndo, rescheduleTasksWithUndo, snoozeTasksWithUndo, somedayTasksWithUndo, toggleTop3ManyWithUndo } from '../tasks/api'
import { MovePicker } from '../tasks/MovePicker'
import { PlanMenu } from '../tasks/PlanMenu'
import type { BulkActions } from '../tasks/TaskMenu'
import { useListVerbs } from '../tasks/useListVerbs'
import { selectTaskRange } from './taskSelection'
import './toPlanSelection.css'

type Point = { x: number; y: number }
interface Selection {
  ids: ReadonlySet<string>
  selecting: boolean
  toggle: (id: string) => void
  pick: (id: string, e: MouseEvent<HTMLElement>) => boolean
  toggleMode: () => void
  all: () => void
  plan: (at: Point) => void
  bulk: BulkActions | undefined
}
const SelectionContext = createContext<Selection | null>(null)

/** One selection per visible To plan surface; existing task mutations retain Undo and sync. */
export function ToPlanSelection({ tasks, scopeRef, active = true, viewKey, children }: {
  tasks: Task[]; scopeRef: RefObject<HTMLElement | null>; active?: boolean; viewKey: string; children: ReactNode
}) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const [mode, setMode] = useState(false)
  const anchor = useRef<string | null>(null)
  const [planAt, setPlanAt] = useState<Point | null>(null)
  const [moveAt, setMoveAt] = useState<Point | null>(null)
  const selected = tasks.filter((t) => ids.has(t.id) && !t.deleted_at && t.status !== 'done')
  const selecting = mode || selected.length > 0
  const visibleIds = () => [...new Set(Array.from(scopeRef.current?.querySelectorAll<HTMLElement>('.unscheduled-task[data-task-id]') ?? [])
    .filter((el) => el.getClientRects().length > 0).map((el) => el.dataset.taskId!))]
  const clear = () => { setIds(new Set()); setMode(false); anchor.current = null; setPlanAt(null); setMoveAt(null) }
  const all = () => { if (active) { setMode(true); setIds(new Set(visibleIds())) } }
  const toggle = (id: string) => { setMode(true); anchor.current = id; setIds((old) => selectTaskRange(old, [], id, null, false)) }
  // Filter/tab/fold changes cannot leave hidden rows in the next bulk operation.
  useEffect(() => {
    if (!active) { clear(); return }
    const visible = new Set(visibleIds())
    setIds((old) => {
      const next = new Set([...old].filter((id) => visible.has(id)))
      return next.size === old.size ? old : next
    })
  }, [active, viewKey, tasks]) // scope and its rendered rows are the authority
  useEscapeStack(active && selecting, clear)
  useSelectAllKey(all, active)

  useEffect(() => {
    if (!active || !selecting) return
    const outside = (e: globalThis.MouseEvent) => {
      const target = e.target as Element | null
      if (target?.closest('.unscheduled-task, .cal-task-select-controls, [role="toolbar"], [role="menu"], [role="dialog"], .kf-overlay-card, .kf-overlay-scrim')) return
      clear()
    }
    document.addEventListener('click', outside)
    return () => document.removeEventListener('click', outside)
  }, [active, selecting])

  const run = (action: (rows: Task[]) => void) => { action(selected); clear() }
  const bulk: BulkActions = {
    count: selected.length,
    onTomorrow: () => run(moveToTomorrowWithUndo),
    onSchedule: (iso, timed) => run((rows) => rescheduleTasksWithUndo(rows, iso, { timed })),
    onSomeday: () => run(somedayTasksWithUndo),
    onMove: (to) => run((rows) => moveTasksWithUndo(rows, to)),
    onDelete: () => run(deleteTasksWithUndo),
    onTop3: () => run(toggleTop3ManyWithUndo),
    onDuplicate: () => run(duplicateTasksWithUndo),
    onSnooze: (iso) => run((rows) => snoozeTasksWithUndo(rows, iso)),
  }
  const verbs = useListVerbs(selected.length > 1 ? bulk : undefined)
  const pick = (id: string, e: MouseEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return false
    if (!(selecting || e.ctrlKey || e.metaKey || e.shiftKey)) return false
    e.preventDefault(); e.stopPropagation(); setMode(true)
    const from = anchor.current
    setIds((old) => selectTaskRange(old, visibleIds(), id, from, e.shiftKey))
    if (!e.shiftKey || !from) anchor.current = id
    return true
  }
  return <SelectionContext.Provider value={{ ids, selecting, toggle, pick, all, plan: setPlanAt, toggleMode: () => selecting ? clear() : setMode(true), bulk: selected.length > 1 ? bulk : undefined }}>
    {children}
    {active && selected.length > 0 && <BulkBar
      count={selected.length}
      onComplete={() => run((rows) => { const undos = rows.map(completeTask); toastUndo(`${rows.length} tasks completed`, () => undos.forEach(undoCompletion)) })}
      onTomorrow={bulk.onTomorrow}
      onSchedule={(e) => setPlanAt({ x: e.clientX, y: e.clientY })}
      onMoveToProject={(e) => setMoveAt({ x: e.clientX, y: e.clientY })}
      onDelete={bulk.onDelete} onTop3={bulk.onTop3} onDuplicate={bulk.onDuplicate}
      onPriority={(e) => verbs.open(selected, 'priority', { x: e.clientX, y: e.clientY })}
      onLabels={(e) => verbs.open(selected, 'labels', { x: e.clientX, y: e.clientY })}
      onSnooze={(e) => verbs.open(selected, 'snooze', { x: e.clientX, y: e.clientY })}
      onClear={clear} onSelectAll={all}
    />}
    {active && planAt && selected[0] && <PlanMenu task={selected[0]} bulkCount={selected.length} position={planAt} onClose={() => setPlanAt(null)} actions={{ schedule: bulk.onSchedule, tomorrow: bulk.onTomorrow, someday: bulk.onSomeday }} />}
    {active && moveAt && <MovePicker position={moveAt} current={null} onPick={bulk.onMove} onClose={() => setMoveAt(null)} />}
    {active && verbs.node}
  </SelectionContext.Provider>
}

export function ToPlanSelectControls() {
  const s = useContext(SelectionContext)
  if (!s) return null
  return <div className="cal-task-select-controls">
    <Button variant="ghost" aria-label={s.selecting ? 'Finish selecting tasks' : 'Select tasks'} onClick={s.toggleMode}>{s.selecting ? 'Done' : 'Select'}</Button>
    {s.selecting && <Button variant="ghost" onClick={s.all}>Select all</Button>}
  </div>
}

export function useToPlanRow(task: Task) {
  const s = useContext(SelectionContext)
  return s ? { selected: s.ids.has(task.id), selecting: s.selecting, toggle: () => s.toggle(task.id), pick: (e: MouseEvent<HTMLElement>) => s.pick(task.id, e), plan: s.ids.has(task.id) && s.bulk ? (x: number, y: number) => s.plan({ x, y }) : undefined, bulk: s.bulk } : null
}
