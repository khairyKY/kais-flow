import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useTasks, cachedTask, completeTask, completeTaskWithUndo, reopenTaskWithUndo, rescheduleDue, toggleTop3, undoCompletion } from '../tasks/api'
import { upsertJournalEntry, useJournalEntries } from '../journal/api'
import { useTimeEntries } from '../focus/api'
import { useProjects } from '../projects/api'
import { useCalendarEvents } from '../calendar/api'
import { formatDuration } from '../tasks/taskDisplay'
import { SelectCircle } from '../tasks/SwipeRow'
import { Button, Checkbox, Star } from '../../components/kit'
import { Icon } from '../../components/Icon'
import { WeekBars } from '../../components/WeekBars'
import { useMinuteNow } from '../today/useMinuteNow'
import { useWeekPlan } from '../today/useWeekPlan'
import { WeekPlanOffer } from '../today/WeekPlanOffer'
import { Collapse } from '../../components/Collapse'
import { EmojiText } from '../../components/EmojiText'
import { cairoDateKey, scheduleTomorrow } from '../../lib/dateShortcuts'
import { hoursText } from '../../lib/dayPlan'
import { playSound, closeTheGarden } from '../../lib/sounds'
import { useEscapeStack } from '../../lib/overlayStack'
import { logActivity } from '../../lib/activity'
import { toastAction, toastUndo } from '../../lib/undo'
import { logRitualFinished, logRitualStep, setSeed, useClosedGoal, useDraft, useRitualStepsToday, useSeedsFor } from './api'
import { goalOutcome, shutdownGoal } from './dailyGoal'
import { useStarEvents } from '../today/api'
import { legacyGoalId } from '../today/goalStore'
import { loopDayKey, loopNow, seedTargetDate } from './loopDay'
import { planVsReal } from './planVsReal'
import { NIGHT_MS, NightPage } from '../../components/dayMark/DayMark'
import { dayMarks } from '../../components/dayMark/marks'
import { useAppSettings } from '../../lib/settings'
import { themeStyleNow } from '../../lib/theme'
import { useRoutineCompletions, useRoutines } from '../routines/api'
import { SHUT_STEPS, closeDay, daysBetween, headerDate, rolledMeta, seedDayName, shutdownPickMove, span, swapIn, sweepRows, tomorrowSuggestions, withPick } from './ritualLogic'
import { Collapsed, FinishScreen, FoldSection, KitRow, Meta, RitualFoot, RitualSheet, Section, WorkloadLine, leaveMs } from './RitualChrome'
import { Num } from '../../components/PageMotion'
import type { Task } from '../../lib/types'

// ── Shut down — design-export/Shutdown.dc.html 8a–8h (night first) + SCREENS-2026-09-28 §Shut down
// rulings 1–6. One sheet: Sweep (Done · Tomorrow, or roll them all), One line (optional, saves to
// the journal), Tomorrow's 3 (pre-suggested seeds for the morning plan), then Close the day and a
// short summary on the way out. Nothing on this screen deletes. Kai: this is the ONLY evening entry
// for tomorrow's 3 — Plan my day never plans tomorrow. ──

interface ShutDraft {
  /** The Sweep's rows in the order first seen (touched rows stay listed). */
  seen: string[]
  /** Rolled to tomorrow here: id → the due date it had, for the second tap that takes it back. */
  rolled: Record<string, string | null>
  doneHere: string[]
  line: string
  saved: { id: string; created_at: string; text: string } | null
  editing: boolean
  /** null until touched: the seeds already planted, else the first three suggestions. */
  stars: string[] | null
  /** Keep the day's goal identifiable if Sweep moves it off today's Top 3. */
  goalId?: string
}

const A = '/ds/assets'

export function EveningRitual({ onClose }: { onClose: () => void }) {
  // A29: the loop day's clock. Past midnight (before 04:00) you are still closing the day you lived,
  // so its plate, its "done", "Left today" and Tomorrow (→ the morning these seeds are for) read that
  // day — not the calendar's, which sent Tomorrow a day late.
  const clock = useMinuteNow()
  const now = loopNow(clock)
  const day = loopDayKey(clock)
  const navigate = useNavigate()
  const { data: taskData, isPending } = useTasks()
  const tasks = taskData ?? []
  const { data: journal = [] } = useJournalEntries()
  const { data: timeEntries } = useTimeEntries()
  const { data: events } = useCalendarEvents()
  const { data: projects = [] } = useProjects()
  const { data: routines = [] } = useRoutines()
  const { data: completions = [] } = useRoutineCompletions()
  const { data: prefs } = useAppSettings()
  const { data: stepsToday } = useRitualStepsToday()
  const { data: savedGoal, isPending: goalPending } = useClosedGoal(day)
  const { data: starEvents = [], isLoading: starsPending } = useStarEvents(tasks.filter((t) => t.top3 || (t.completed_at && loopDayKey(new Date(t.completed_at)) === day)).map((t) => t.id))
  const seeded = useSeedsFor(seedTargetDate(now))
  const [draft, setDraft, clearDraft] = useDraft<ShutDraft>('shutdown', day, () => ({ seen: [], rolled: {}, doneHere: [], line: '', saved: null, editing: false, stars: null }))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [summary, setSummary] = useState<string[] | null>(null)
  const [leaving, setLeaving] = useState(false)
  const closeRef = useRef<() => void>(onClose)
  const rollUndo = useRef(new Map<string, () => void>())
  const finished = useRef(false)

  const byId = new Map(tasks.map((t) => [t.id, t]))
  const goal = draft.goalId ? byId.get(draft.goalId) : shutdownGoal(tasks, legacyGoalId(), starEvents, clock)
  const outcome = savedGoal ?? (goal && goalOutcome(goal, day))
  const touched = new Set([...Object.keys(draft.rolled), ...draft.doneHere])
  const sweep = sweepRows(tasks, draft.seen, touched, now)
  const rows = sweep.rows
  const isRolled = (t: Task) => t.id in draft.rolled
  const open = rows.filter((t) => t.status === 'todo' && !isRolled(t))
  const suggestions = tomorrowSuggestions(tasks, rows, now)
  const stars = (draft.stars ?? (seeded.length ? seeded.map((t) => t.id) : suggestions.filter((s) => s.task.id !== outcome?.taskId).slice(0, 3).map((s) => s.task.id))).filter((id) => byId.get(id)?.status === 'todo')
  const targetDay = seedTargetDate(clock)
  const week = useWeekPlan(targetDay, clock, { picks: stars, goalId: stars[0], carryOverFrom: day }, true)
  const seedList = [...suggestions, ...stars.filter((id) => !suggestions.some((s) => s.task.id === id)).map((id) => ({ task: byId.get(id)!, why: 'Planted' }))]
  const doneToday = tasks.filter((t) => t.completed_at && loopDayKey(new Date(t.completed_at)) === day).length
  const comparison = useMemo(() => taskData !== undefined && events !== undefined && timeEntries !== undefined
    ? planVsReal(day, events, timeEntries, taskData)
    : null, [day, events, timeEntries, taskData])
  const focused = comparison?.realMin ?? 0
  const stats = [`${doneToday} done`, ...(focused > 0 ? [`${span(Math.round(focused))} focused`] : [])]
  const selecting = selected.size > 0
  useEscapeStack(selecting, () => setSelected(new Set())) // Back leaves selection mode before the sheet
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name

  // "Sweep" is walked once nothing is left in it here; "One line" once a line is saved.
  const swept = rows.length > 0 && open.length === 0
  const wasSwept = useRef(swept)
  const loggedHere = useRef(new Set<string>())
  const logStep = (step: string) => {
    if (stepsToday?.evening.has(step) || loggedHere.current.has(step)) return
    loggedHere.current.add(step)
    logRitualStep('evening', step)
  }
  useEffect(() => {
    if (swept && !wasSwept.current && !isPending) logStep('sweep')
    wasSwept.current = swept
  })

  // ── Sweep (ruling 1): checkbox = Done; Tomorrow (or swipe right) = tomorrow 09:00, and a second
  // tap takes it back; long-press selects for bulk Done / Tomorrow. No ⋯, no swipe-left. ──
  const seen = sweep.seen
  function check(t: Task, next: boolean) {
    if (!next) return void reopenTaskWithUndo(t)
    completeTaskWithUndo(t)
    setDraft((d) => ({ seen, goalId: d.goalId ?? (goal?.id === t.id ? t.id : undefined), doneHere: [...d.doneHere, t.id] }))
  }
  function roll(list: Task[]) {
    const fresh = list.filter((t) => !isRolled(t) && t.status === 'todo')
    fresh.forEach((t) => rollUndo.current.set(t.id, rescheduleDue(t, scheduleTomorrow(now))))
    setDraft((d) => ({ seen, goalId: d.goalId ?? fresh.find((t) => t.id === goal?.id)?.id, rolled: { ...d.rolled, ...Object.fromEntries(fresh.map((t) => [t.id, t.due_at])) } }))
  }
  function unroll(t: Task) {
    // The roll's own Undo puts a calendar block it took off back too; after a reload (the draft
    // survives, the closure doesn't) the due date alone goes back.
    const undo = rollUndo.current.get(t.id)
    rollUndo.current.delete(t.id)
    if (undo) undo()
    else rescheduleDue(t, draft.rolled[t.id] ?? null)
    setDraft((d) => {
      const rolled = { ...d.rolled }
      delete rolled[t.id]
      return { rolled }
    })
  }
  function toggleSel(id: string) {
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }
  function bulkDone() {
    const list = rows.filter((t) => selected.has(t.id) && t.status === 'todo')
    const undos = list.map((t) => completeTask(t))
    setDraft((d) => ({ seen, goalId: d.goalId ?? list.find((t) => t.id === goal?.id)?.id, doneHere: [...d.doneHere, ...list.map((t) => t.id)] }))
    toastUndo(list.length === 1 ? 'Done' : `${list.length} done`, () => undos.forEach(undoCompletion))
    setSelected(new Set())
  }
  function bulkTomorrow() {
    roll(rows.filter((t) => selected.has(t.id)))
    setSelected(new Set())
  }

  // ── One line (ruling 3): the last two lines in Caveat; Save → "Saved to journal ✓" + Edit. ──
  const pastLines = journal.filter((e) => e.entry_date < day && e.body.trim() && e.id !== draft.saved?.id).slice(0, 2)
  const showSaved = !!draft.saved && !draft.editing
  function saveLine(): boolean {
    const text = draft.line.trim()
    if (!text) return false
    const prior = draft.saved
    const entry = upsertJournalEntry(prior ? { id: prior.id, created_at: prior.created_at, entry_date: day, body: text } : { entry_date: day, body: text }, !prior)
    // S8 (polish-f1): the event says a line was written, never what it says.
    if (!prior) logActivity('journal.line_added', 'ritual', day, { date: day })
    setDraft({ saved: { id: entry.id, created_at: entry.created_at, text }, editing: false })
    logStep('line')
    return true
  }

  // ── Tomorrow's 3 (ruling 2): seed rows — star + title + why. A 4th star shows the swap toast. ──
  function toggleStar(id: string) {
    const r = withPick(stars, id)
    if (r.full) {
      toastAction("Tomorrow's 3 is full — swap one out?", 'Swap', () => setDraft((d) => ({ stars: swapIn(d.stars ?? stars, id) })))
      return
    }
    setDraft({ stars: r.picks })
  }

  function removeMovedPick(id: string) {
    const change = shutdownPickMove(id, stars, draft.rolled)
    if (!change) return
    const undoRoll = rollUndo.current.get(id)
    rollUndo.current.delete(id)
    setDraft(change.remove)
    return () => {
      if (finished.current || loopDayKey(new Date()) !== day) return
      if (undoRoll) rollUndo.current.set(id, undoRoll)
      setDraft(change.restore)
    }
  }

  // Close the day: writes the line, plants Tomorrow's 3 as seeds (starred Sweep rows roll to
  // tomorrow 09:00), logs the ritual finished, quiets the garden, then the summary (ruling 5).
  function closeTheDay() {
    // The goal is read from the star history and any earlier close: not before both have loaded.
    if (summary || leaving || isPending || goalPending || starsPending) return
    const nowClosed = new Date()
    if (loopDayKey(nowClosed) !== day) return onClose()
    finished.current = true
    const wroteLine = (draft.line.trim() && !showSaved ? saveLine() : false) || !!draft.saved
    const plan = closeDay(stars, seeded.map((t) => t.id), new Set(open.map((t) => t.id)))
    plan.seed.forEach((id) => byId.get(id) && setSeed(byId.get(id)!, true))
    plan.unseed.forEach((id) => byId.get(id) && setSeed(byId.get(id)!, false))
    plan.roll.forEach((id) => byId.get(id) && rescheduleDue(byId.get(id)!, scheduleTomorrow(now)))
    const steps = SHUT_STEPS.filter((s) => s !== 'line' || wroteLine)
    steps.forEach(logStep)
    logRitualFinished('evening', steps, nowClosed, !savedGoal && outcome ? { goal: outcome } : {})
    if (!savedGoal && outcome?.status === 'unfinished') {
      const current = cachedTask(outcome.taskId)
      if (current?.top3) toggleTop3(current)
    }
    playSound('ritual_done') // before the garden closes: closing it is what silences it
    // Settings 3a: "The garden is silent after you close it." Quiet hours lift at the date turn.
    closeTheGarden(loopDayKey(new Date()))
    // R8: everything above is written now; the sheet's content fades (150ms), then the finish screen.
    const done = [...stats, ...(outcome ? [`Goal ${outcome.status === 'achieved' ? 'achieved' : 'left open'}`] : []), `${stars.length} seeded`]
    setLeaving(true)
    window.setTimeout(() => {
      setSummary(done)
      setLeaving(false)
      clearDraft()
    }, leaveMs())
  }
  // Bubbly / Glass (Kai 2026-12-24): the day is kept — its vine pressed, or a note in ink — with true words.
  const nightPage = themeStyleNow() !== 'journal'
  useEffect(() => {
    if (!summary) return
    const t = setTimeout(() => closeRef.current(), nightPage ? NIGHT_MS : 3000) // long enough to read the note
    return () => clearTimeout(t)
  }, [summary, nightPage])

  if (summary) {
    return (
      <RitualSheet
        title=""
        sub=""
        onClose={onClose}
        left={
          <FinishScreen img={`${A}/clover/resting.png`} title="The garden's closed." dusk page={nightPage ? (
            <NightPage day={day} name={prefs?.display_name?.trim()} marks={dayMarks(tasks, completions, routines, { key: day, has: (at) => loopDayKey(at) === day, goalId: outcome?.taskId, topIds: new Set(tasks.filter((t) => t.top3_rank != null).map((t) => t.id)) })} />
          ) : undefined}>
            {!nightPage && <span className="rt-note">See you in the morning ✿</span>}
            {/* The page has already said how much was done. */}
            <div className="rt-meta">{(nightPage ? summary.slice(1) : summary).map((s) => <span key={s}>{s}</span>)}</div>
            {/* The Notebook page, for people who set up their paper journal at night. Past midnight the
                morning these seeds are for is already "today" on the calendar. */}
            <button type="button" className="rt-link" onClick={() => navigate(`/notebook?day=${seedTargetDate(new Date()) === cairoDateKey(new Date()) ? 'today' : 'tomorrow'}`)}>
              Write tomorrow’s page
              <Icon name="chevright" size={16} />
            </button>
          </FinishScreen>
        }
        right={null}
        footer={(close) => {
          closeRef.current = close
          return (
            <div style={{ flex: 1, display: 'flex', justifyContent: 'center' }}>
              <Button type="button" onClick={close}>
                Goodnight
              </Button>
            </div>
          )
        }}
      />
    )
  }

  const sweepSection = (
    <FoldSection empty={rows.length === 0} line={<Collapsed label="Sweep" line="Everything tended ✿" />}>
        <Section first label={<>Sweep · <Num value={touched.size > 0 ? `${open.length} of ${rows.length}` : open.length} /> left</>} link={open.length > 0 ? { label: 'Roll all to tomorrow', onClick: () => roll(open) } : undefined} />
        {rows.map((t) => {
          const done = t.status === 'done'
          const rolled = isRolled(t)
          const due = rolled ? draft.rolled[t.id] : t.due_at
          const late = due && !done ? daysBetween(cairoDateKey(new Date(due)), cairoDateKey(now)) : 0
          const sel = selected.has(t.id)
          return (
            <KitRow
              key={t.id}
              task={t}
              done={done}
              selected={sel}
              lead={selecting && !done ? <SelectCircle on={sel} title={t.title} /> : <Checkbox checked={done} label={t.title} bloom={t.top3} onChange={(next) => check(t, next)} />}
              meta={[
                !done && projectName(t.project_id) && <Meta key="p" dot="var(--acc-moss)">{projectName(t.project_id)}</Meta>,
                late > 0 && <Meta key="o" tone="var(--sig-overdue)">Overdue {late}d</Meta>,
                !done && t.top3 && <Meta key="t">Top 3</Meta>,
                t.duration_min != null && <Meta key="m">{formatDuration(t.duration_min)}</Meta>,
                rolled && <Meta key="r" tone="var(--acc-sage-text)">{rolledMeta(now)}</Meta>,
              ]}
              trail={
                !done &&
                !selecting && (
                  <span className="rt-trail">
                    <Button type="button" variant="secondary" selected={rolled} icon={rolled ? undefined : <Icon name="tomorrow" size={20} />} onClick={() => (rolled ? unroll(t) : roll([t]))}>
                      Tomorrow
                    </Button>
                  </span>
                )
              }
              swipe={{
                actions: done || rolled ? undefined : { tomorrow: () => roll([t]) },
                onLongPress: done ? undefined : () => setSelected(new Set([t.id])),
                selecting: selecting && !done,
                onSelectTap: () => toggleSel(t.id),
              }}
            />
          )
        })}
    </FoldSection>
  )

  const lineSection = (
    <>
      <Section label="One line" />
      <div className="rt-line">
        {pastLines.map((e) => (
          <div key={e.id} className="rt-past">
            <span className="rt-past-date">{pastDate(e.entry_date)}</span>
            <span className="rt-hand">{e.body.trim().split('\n')[0]}</span>
          </div>
        ))}
        {showSaved ? (
          <>
            <div className="rt-past" style={{ alignItems: 'center', minHeight: 48, marginTop: 6 }}>
              <span className="rt-past-date">{pastDate(day)}</span>
              <span className="rt-hand is-mine" style={{ flex: 1, minWidth: 0 }}>{draft.saved!.text}</span>
              <Button type="button" variant="ghost" onClick={() => setDraft({ editing: true, line: draft.saved!.text })}>
                Edit
              </Button>
            </div>
            <div className="rt-saved">Saved to journal ✓</div>
          </>
        ) : (
          <div className="rt-line-form">
            <input
              className="rt-input"
              style={{ flex: 1, minWidth: 0 }}
              value={draft.line}
              placeholder="How did today go?"
              aria-label="One line about today"
              enterKeyHint="done"
              onChange={(e) => setDraft({ line: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveLine()
              }}
            />
            <Button type="button" variant="secondary" onClick={saveLine}>
              Save
            </Button>
          </div>
        )}
      </div>
    </>
  )

  const seedsSection = (
    <>
      <Section first={false} label={`Tomorrow's 3 · ${stars.length}/3`} link={{ label: 'All tasks', onClick: () => navigate('/tasks') }} />
      {seedList.map(({ task: t, why }) => {
        const i = stars.indexOf(t.id)
        return (
          <div key={t.id} className="rt-seedrow" id={`rt-seed-${t.id}`}>
            <Star on={i >= 0} label={t.title} onChange={() => toggleStar(t.id)} />
            <div className="rt-body">
              <div className="rt-title">{t.title}</div>
              <div className="rt-meta">
                {i === 0 && <Meta tone="var(--acc-gold)">✶ Goal</Meta>}
                <Meta>{why}</Meta>
                {t.duration_min != null && <Meta>{formatDuration(t.duration_min)}</Meta>}
              </div>
            </div>
          </div>
        )
      })}
      {week && (week.weight.booked > 0 || week.weight.grade !== 'manageable') &&
        <div className="rt-tomorrow-load">
          {week.weight.grade === 'manageable'
            ? <div className="week-planned" aria-live="polite">{hoursText(week.weight.booked)} h planned</div>
            : <>
              <WorkloadLine weight={week.weight} />
              <WeekBars bars={week.bars} selected={targetDay} />
              <WeekPlanOffer plan={week} day={targetDay} onMove={removeMovedPick} />
            </>}
        </div>}
      <div className="rt-planted">
        <img src={`${A}/clover/seedling.png`} alt="" />
        <span className="rt-note">Planted for {seedDayName(now)} — the morning plan opens with these ✿</span>
      </div>
    </>
  )

  const status = `${stars.length} seed${stars.length === 1 ? '' : 's'} for ${seedDayName(now, 'short')}`
  return (
    <RitualSheet
      title="Shut down"
      sub={[headerDate(now), ...stats].join(' · ')}
      onClose={onClose}
      leaving={leaving}
      left={
        <>
          {outcome && (
            <section aria-label="Goal of the day">
              <Section first label="Goal of the day" />
              <div className="rt-line">
                <div className="rt-title">{outcome.title}</div>
                <span className="rt-note">{outcome.status === 'achieved' ? 'Achieved' : savedGoal ? 'Not finished' : 'Still open'}</span>
              </div>
            </section>
          )}
          {comparison && (comparison.plannedMin > 0 || comparison.realMin > 0) && <DayTimeComparison report={comparison} />}
          {sweepSection}
          {lineSection}
        </>
      }
      right={seedsSection}
      footer={(close) => {
        closeRef.current = close
        return selecting ? (
          <div className="rt-foot-row" style={{ flex: 1 }}>
            <span className="rt-mono" style={{ flex: 1, minWidth: 0 }}>{selected.size} selected</span>
            <Button type="button" variant="secondary" icon={<Icon name="tomorrow" size={20} />} onClick={bulkTomorrow}>
              Tomorrow
            </Button>
            <Button type="button" variant="secondary" icon={<Icon name="check" size={20} />} onClick={bulkDone}>
              Done
            </Button>
          </div>
        ) : (
          <RitualFoot status={status} cta={<Button type="button" disabled={isPending || goalPending || starsPending} onClick={closeTheDay}>Close the day</Button>} />
        )
      }}
    />
  )
}

const timeStatus = { done: 'done', unconfirmed: 'not checked off', worked: 'worked on', unplanned: 'unplanned' }

function DayTimeComparison({ report }: { report: ReturnType<typeof planVsReal> }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const { plannedMin, realMin, rows } = report
  const line = <span>{plannedMin ? `Planned ${span(Math.round(plannedMin))}` : 'Nothing planned'} · Focused {span(Math.round(realMin))}</span>
  if (!rows.length) return <div className="rt-time-trigger is-plain">{line}</div> // only focus time with no task: nothing to unfold
  return (
    <div>
      <button type="button" className="rt-time-trigger" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        {line}
        <span className="rt-time-caret">
          {open ? 'Hide' : `${rows.length} ${rows.length === 1 ? 'task' : 'tasks'}`}
          <Icon name="chevdown" size={16} />
        </span>
      </button>
      <Collapse open={open} id={listId}>
        <div className="rt-time-list">
          {rows.map((row) => {
            const status = row.plannedMin ? row.state : 'unplanned'
            return (
              <div className="rt-time-row" key={row.taskId}>
                <div>
                  <span dir="auto"><EmojiText text={row.title} /></span>
                  <span className="rt-time-meta">{row.plannedMin ? `Planned ${span(Math.round(row.plannedMin))}` : 'Unplanned'} · Focused {span(Math.round(row.realMin))}</span>
                </div>
                <span className="rt-time-status" data-status={status}>{timeStatus[status]}</span>
              </div>
            )
          })}
        </div>
      </Collapse>
    </div>
  )
}

/** "Sat 26" — a journal line's mono date. */
function pastDate(key: string): string {
  const d = new Date(`${key}T12:00:00Z`)
  return `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`
}
