import { useEffect, useState, type CSSProperties } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useTasks, editWithUndo, setSomeday, toggleTop3, deleteTasksWithUndo, toggleTaskWithUndo } from '../tasks/api'
import { TypedTime } from '../../components/TypedTime'
import { taskMinutes } from '../../../../supabase/functions/_shared/blockLength.ts'
import { useTaskDraft } from '../tasks/useTaskDraft'
import { subtasksOf } from '../tasks/subtasks'
import { PhotoSource, SubtaskList, TaskMoreMenu, TaskProperties, anchorUnder, useTaskControls } from '../tasks/TaskFields'
import { dayWord } from '../tasks/taskSheetMath'
import { listState } from '../journal/journalDay'
import { deleteEventWithUndo, scheduleTaskWithUndo, useCalendarEvents } from './api'
import { Icon } from '../../components/Icon'
import { MiniFocus } from '../focus/MiniFocus'
import { useAllInboxItems } from '../inbox/api'
import { linkLabel, taskLink } from '../../lib/links'
import { timeRange, timeText, zoneTimeKey, zoneToIso } from './eventTime'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { useAppZone } from '../../lib/appZone'
import { useOnline } from '../../lib/useOnline'
import { dayShort, fromMin, toMin } from '../../components/pickerMath'
import { useIsMobile } from '../../components/BottomSheet'
import { EmptyState, ErrorCard, OfflineChip, Skeleton } from '../../components/States'
import { BackLink, Button, Checkbox, KeyCombo, SectionLabel, Toggle } from '../../components/kit'
import { FLabel, FHelp } from './formFields'
import type { Task } from '../../lib/types'
import '../tasks/taskSheet.css'

// ── Editor.dc.html 1a — task detail, the full page (the popover's "Open full ↗" lands here).
// Sidebar/topbar are the shell's (AppLayout); this owns everything past the breadcrumb. Its fields
// open the same pickers as the phone task sheet and the desktop popover (features/tasks/TaskFields:
// Plan, Move to…, Priority, Repeat + Custom…, Remind, Duration, the ⋯ list, the subtask rows), so the
// three can't drift apart. Subtasks (1a's "Subtasks · 1 of 3") are children one level deep via
// tasks.parent_task_id (migration 0029) — hidden on a task that is itself a child. Days and times are
// the user's (app_settings.timezone), not the device's. On a phone a task is the task sheet over the
// page you were on (features/tasks/TaskSheet), so a cold /tasks/:id link lands on Tasks with it open. ──

function taskCherryStage(task: Task): 'bud' | 'opening' | 'bloom' | 'fallen' {
  if (task.status === 'done') return 'fallen'
  if (task.someday) return 'bloom'
  if (task.scheduled_start) return 'opening'
  return 'bud'
}

export function TaskEditorPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const tasksQuery = useTasks()
  const online = useOnline()

  if (isMobile) return <Navigate to={`/tasks?task=${id}`} replace />
  const task = tasksQuery.data?.find((t) => t.id === id)
  if (task) return <Editor key={task.id} task={task} tasks={tasksQuery.data!} />

  // MK States: a skeleton while it comes; offline and never loaded, say so; a failed load, Retry;
  // loaded and not there, it's gone.
  const state = listState(tasksQuery, online)
  return (
    <div>
      <BackLink to="/tasks">Tasks</BackLink>
      <div style={{ marginTop: 24, maxWidth: 560 }}>
        {state === 'loading' ? (
          <Skeleton rows={3} />
        ) : state === 'away' ? (
          <OfflineChip>This task will be here when you’re back online</OfflineChip>
        ) : state === 'resting' ? (
          <ErrorCard message="Couldn’t load this task." onRetry={() => void tasksQuery.refetch()} />
        ) : (
          <EmptyState image="/ds/assets/cherry/fallen.png" line="This task may have been deleted." action={{ label: 'Back to Tasks', onClick: () => void navigate('/tasks') }} variant="secondary" />
        )}
      </div>
    </div>
  )
}

function Editor({ task, tasks }: { task: Task; tasks: Task[] }) {
  const navigate = useNavigate()
  const zone = useAppZone()
  const { data: events = [] } = useCalendarEvents()
  const { data: inboxItems = [] } = useAllInboxItems()
  const draft = useTaskDraft(task)
  const { title, notes, saveTitle, saveNotes } = draft
  const controls = useTaskControls(task)
  const { actions, edit } = controls
  const [more, setMore] = useState<{ x: number; y: number } | null>(null)

  // Editor.dc.html 1a shows a ⌘⏎ hint next to Save — wire it so the hint is true.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleSave() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const now = new Date()
  const due = task.due_at ? new Date(task.due_at) : null
  const dueDate = due ? zoneDateKey(due, zone) : ''
  const dueTime = due ? zoneTimeKey(due, zone) : ''
  const linkedEvent = events.find((e) => e.task_id === task.id && !e.deleted_at)
  const linkedInbox = inboxItems.find((i) => i.filed_task_id === task.id)
  const link = taskLink(task) // a filed GitHub issue (P6 step 4) or a captured page (P7e A19)
  const stage = taskCherryStage(task)
  const statusLabel = task.status === 'done' ? 'Done' : task.status === 'cancelled' ? 'Cancelled' : 'Open'
  // Children come straight from the tasks cache — no extra query needed.
  const subtasks = subtasksOf(tasks, task.id)
  const day = (iso: string) => dayShort(zoneDateKey(new Date(iso), zone))
  const edited = new Date(task.updated_at)
  const editedWord = dayWord(zoneDateKey(edited, zone), now)

  function handleDelete() {
    deleteTasksWithUndo([task])
    void navigate('/tasks')
  }

  function handleSave() {
    saveTitle()
    saveNotes()
    void navigate('/tasks')
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <BackLink to="/tasks">Tasks</BackLink>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>
          Created {day(task.created_at)}
          {task.updated_at !== task.created_at && ` · edited ${editedWord === 'Today' || editedWord === 'Tomorrow' ? editedWord.toLowerCase() : editedWord} ${timeText(edited, zone)}`}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginTop: 24 }}>
        <Checkbox
          checked={task.status === 'done'}
          onChange={() => toggleTaskWithUndo(task)}
          size={22}
          style={{ borderRadius: 'var(--radius-check)', marginTop: 9, ...(task.status === 'done' ? { background: 'var(--sig-done)' } : {}) }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
            <span style={{ ...PILL, background: task.status === 'done' ? 'color-mix(in srgb, var(--check-border) 30%, transparent)' : 'color-mix(in srgb, var(--acc-sage) 18%, transparent)', color: task.status === 'done' ? 'var(--ink-faint)' : 'var(--acc-sage-text)' }}>{statusLabel}</span>
            {linkedInbox?.kind === 'voice' && <span style={{ ...PILL, border: '1px solid var(--line-solid)', color: 'var(--ink-faint)' }}>Via voice</span>}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" style={{ ...PILL, border: '1px solid var(--line-solid)', color: 'var(--ink-muted)', textDecoration: 'none' }}>{linkLabel(link)} ↗</a>
            )}
            <PhotoSource task={task} style={{ ...PILL, display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--line-solid)', color: 'var(--ink-muted)', background: 'none', cursor: 'pointer' }} />
          </div>
          <input
            value={title}
            aria-label="Title"
            onChange={(e) => draft.setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            style={{ width: '100%', margin: 0, fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 34, lineHeight: 1.15, letterSpacing: '-0.01em', color: 'var(--ink-body)', background: 'none', border: 'none', outline: 'none', padding: 0 }}
          />
          <div className="kf-help" style={{ marginTop: 6 }}>click the title to edit · saves when you leave it</div>
        </div>
        <img src={`/ds/assets/cherry/${stage}.png`} alt="" style={{ height: 52, flex: 'none', filter: 'var(--shadow-drop-sm)', marginTop: 2 }} />
        <button
          type="button"
          onClick={() => edit('top3', () => toggleTop3(task))}
          title={task.top3 ? 'Remove from Top-3' : 'Add to Top-3'}
          style={{ color: 'var(--acc-terra)', fontSize: 22, flex: 'none', marginTop: 6, background: 'none', border: 'none', cursor: 'pointer', opacity: task.top3 ? 1 : 0.3 }}
        >★</button>
        <button type="button" className="kf-row-more te-more" aria-label={`More for "${task.title}"`} aria-haspopup="menu" aria-expanded={more !== null} onClick={(e) => { controls.closePicker(); setMore(anchorUnder(e)) }}>
          <Icon name="dots" size={20} />
        </button>
      </div>

      <div className="te-body">
        <div style={{ minWidth: 0 }}>
          <FLabel>Notes</FLabel>
          <textarea
            value={notes}
            aria-label="Notes"
            onChange={(e) => draft.setNotes(e.target.value)}
            onBlur={saveNotes}
            placeholder="Anything worth remembering when you sit down to do it…"
            style={{ marginTop: 8, width: '100%', minHeight: 150, background: 'var(--paper-bone)', border: '1px solid var(--line-card)', borderRadius: 6, padding: '14px 16px', fontSize: 'max(var(--field-min), 13.5px)', lineHeight: 1.65, color: 'var(--ink-body)', fontFamily: 'var(--font-ui)', resize: 'vertical' }}
          />
          <FHelp>Plain text · autosaves when you leave the field</FHelp>
          <TaskProperties task={task} controls={controls} onPickerOpen={() => setMore(null)} now={now} />

          {/* Subtasks — Editor.dc.html 1a:332. Hidden on a child task: one level deep only. */}
          {!task.parent_task_id && (
            <div style={{ marginTop: 18 }}>
              <SubtaskList subs={subtasks} draft={draft} edit={edit} dense />
            </div>
          )}

          {(linkedEvent || linkedInbox) && (
            <>
              <SectionLabel style={{ margin: '26px 0 10px' }}>Linked</SectionLabel>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {linkedEvent && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, background: 'color-mix(in srgb, var(--acc-lavender) 16%, transparent)', borderLeft: '3px solid var(--acc-lavender)', borderRadius: 'var(--radius-block)', padding: '9px 13px' }}>
                    <span style={{ ...LINK, color: 'var(--acc-lavender-text)' }}>
                      Block · {day(linkedEvent.starts_at).slice(0, 3)} {timeRange(new Date(linkedEvent.starts_at), new Date(linkedEvent.ends_at), zone)}
                    </span>
                    <Link to="/calendar" style={{ ...LINK, color: 'var(--acc-lavender-deep)', textDecoration: 'none' }}>View on calendar →</Link>
                    <button type="button" onClick={() => deleteEventWithUndo(linkedEvent, 'Unscheduled')} style={{ ...LINK, color: 'var(--acc-terra)', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>Unschedule</button>
                  </span>
                )}
                {linkedInbox && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, background: 'color-mix(in srgb, var(--acc-hydrangea) 14%, transparent)', borderLeft: '3px solid var(--acc-hydrangea)', borderRadius: 'var(--radius-input)', padding: '9px 13px' }}>
                    <span style={{ ...LINK, color: 'var(--acc-hydrangea-deep)' }}>
                      Capture · {linkedInbox.kind}, {day(linkedInbox.created_at)}
                    </span>
                    <Link to="/inbox" style={{ ...LINK, color: 'var(--acc-hydrangea-deep)', textDecoration: 'none' }}>Open in inbox →</Link>
                  </span>
                )}
              </div>
            </>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 44, paddingTop: 16, borderTop: '1px solid var(--line-card)', flexWrap: 'wrap', gap: 12 }}>
            {/* Flow Audit §4: no confirm — it goes to Trash with an Undo (the toast says so). Kai 2026-10-17
                picked A: a quiet trash + words, terra on hover; the ⋯ by the title has Delete too (C). */}
            <Button variant="ghost" className="te-del" icon={<Icon name="delete" size={18} />} onClick={handleDelete}>Delete task</Button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              {/* J-17 / 2026-09-26 decision: every shortcut hint is the kit's keycap (was hand-rolled mono text). */}
              <KeyCombo keys={['⌘', '⏎']} size="sm" />
              <Button onClick={handleSave}>Save</Button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* R4-D3 (2026-07-20 ruling): a Focus entry point right on the task, with the tiny
              pomodoro beside it — same session as /focus, so it keeps running either way.
              Only for open tasks: nothing to focus on once it's done. */}
          {task.status === 'todo' && <MiniFocus task={task} />}

          <div style={SIDE_CARD}>
            <SectionLabel style={{ marginBottom: 12 }}>Schedule</SectionLabel>
            {/* Queue 16: or type it — "7–8:30", "7:10 pm", "in 2h" put the block there (on its day, else the
                due day, else today); "50m" is the length (the Duration chips' own write). */}
            <TypedTime
              dense
              start={linkedEvent ? toMin(zoneTimeKey(new Date(linkedEvent.starts_at), zone)) : dueTime ? toMin(dueTime) : null}
              minutes={taskMinutes(task)}
              onApply={(r, typed) => {
                if (typed.start == null) return void (r.minutes && actions.duration?.(r.minutes))
                const day = linkedEvent ? zoneDateKey(new Date(linkedEvent.starts_at), zone) : dueDate || zoneDateKey(now, zone)
                const startsAt = zoneToIso(day, fromMin(typed.start), zone)
                scheduleTaskWithUndo(task, startsAt, new Date(Date.parse(startsAt) + (r.minutes ?? 30) * 60_000).toISOString())
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line-dashed)' }}>
              <div>
                <div style={{ fontSize: 13, color: 'var(--ink-body)' }}>Someday</div>
                <FHelp style={{ marginTop: 2 }}>rests in the fern · leaves every list</FHelp>
              </div>
              <Toggle on={task.someday} label="Someday" onToggle={() => editWithUndo([task], task.someday ? 'Out of someday' : 'Parked for someday', (t) => setSomeday(t, !task.someday))} />
            </div>
          </div>

        </div>
      </div>

      {controls.menu}
      {more && <TaskMoreMenu task={task} at={more} block={linkedEvent} edit={edit} onClose={() => setMore(null)} onDelete={handleDelete} />}
    </div>
  )
}

const LINK: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)' }
const PILL: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', padding: '5px 10px', borderRadius: 'var(--radius-pill)' }
const SIDE_CARD: CSSProperties = { background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 17px 15px' }
