import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { EmojiText } from '../../components/EmojiText'
import { useDomains } from '../domains/api'
import { useProjects } from '../projects/api'
import { useAreas } from '../areas/api'
import { useTasks } from '../tasks/api'
import { useCalendarEvents } from '../calendar/api'
import { useTimeEntries } from '../focus/api'
import { useRoutines, useRoutineCompletions } from '../routines/api'
import { computeStreak, completionRate, computeTrellisDays, routineStartKey } from '../routines/streaks'
import { cairoDateKey } from '../../lib/dateShortcuts'
import { addDays, startOfWeek, weekClosedAt } from './reviewWeek'
import { addDaysToKey, loopDayKey, loopNow } from './loopDay'
import { weekPlanVsReal } from './weekPlanVsReal'
import { span, spokenSpan } from './ritualLogic'
import { appZone } from '../../lib/appZone'
import { clockOptions } from '../../lib/clock'
import { fernByFraction } from '../../lib/growthStages'
import { toastUndo } from '../../lib/undo'
import { useSlipping, markReviewed } from '../slipping/api'
import { useReviewEventsThisWeek, logReviewEvent } from './api'
import { useMotionEnabled } from '../../lib/motion'
import { StageImg } from '../../components/PageMotion'
import { Collapse } from '../../components/Collapse'
import { FieldLabel } from './RitualChrome'
import { Button, SectionLabel } from '../../components/kit'
import { useIsMobile } from '../../components/BottomSheet'
import type { Area, CalendarEvent, Domain, Project, Routine, RoutineCompletion, Task } from '../../lib/types'

// ── Weekly Review — pixel contract Review.dc.html 1a (desktop sweep + right rail), 1b
// (iPhone), 3c (the season so far, redone — turn 3's own header says "'the season so far'
// gets a stronger trend", so 3c explicitly supersedes 2c's plainer version of the same
// widget). The Weekly Letter (2a/2b + turn 4's envelope) is DROPPED per Kai's 2026-07-19
// ruling — the page opens straight into the sweep. ──

const A = '/ds/assets'

// "Hours" throughout this page means time actually blocked on the calendar (the same real
// proxy the Closing Ritual's sun dial uses) — completed-task duration_min is too sparse
// (often null) to carry a whole review page. `taskFilter` scopes to a domain/project via
// the event's linked task; omit it for a domain-agnostic total.
function eventHours(events: CalendarEvent[], tasksById: Map<string, Task>, start: Date, end: Date, taskFilter?: (t: Task) => boolean): number {
  return (
    events
      .filter((e) => !e.all_day && new Date(e.starts_at) >= start && new Date(e.starts_at) < end)
      .filter((e) => {
        if (!taskFilter) return true
        const t = e.task_id ? tasksById.get(e.task_id) : undefined
        return t ? taskFilter(t) : false
      })
      .reduce((sum, e) => sum + (new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 3_600_000, 0)
  )
}
function doneCount(tasks: Task[], start: Date, end: Date): number {
  return tasks.filter((t) => t.completed_at && new Date(t.completed_at) >= start && new Date(t.completed_at) < end).length
}

/** The four sweep verdicts — Review.dc.html 1a's chips, verbatim labels + styles. "park it"
 * records a verdict, nothing destructive (punch item 45's explicit ruling — no archive). */
export type SweepVerdict = 'still moving' | 'park it' | 'needs a look' | 'reviewed ✓'
const VERDICTS: SweepVerdict[] = ['still moving', 'park it', 'needs a look', 'reviewed ✓']
// B D12: an unchosen verdict carries a 3:1 edge and body ink (park it keeps its dashed edge, needs a
// look its terra wash); the chosen one is ink-filled (VERDICT_ON) instead of dimming the others.
const VERDICT_STYLE: Record<SweepVerdict, CSSProperties> = {
  'still moving': { border: '1px solid var(--line-control)', color: 'var(--ink-body)' },
  'park it': { border: '1px dashed var(--line-control)', color: 'var(--ink-body)' },
  'needs a look': { background: 'color-mix(in srgb, var(--acc-terra) 14%, transparent)', color: 'var(--acc-terra)' },
  'reviewed ✓': { border: '1px solid var(--line-control)', color: 'var(--ink-body)' },
}
const VERDICT_ON: CSSProperties = { background: 'var(--sel-bg)', border: '1px solid var(--sel-bg)', color: 'var(--sel-ink)' }

export function WeeklyReviewPage() {
  const isMobile = useIsMobile()
  const { data: domains = [] } = useDomains()
  const { data: projects = [] } = useProjects()
  const { data: areas = [] } = useAreas()
  const { data: taskData } = useTasks()
  const { data: eventData } = useCalendarEvents()
  const { data: entries } = useTimeEntries()
  const tasks = taskData ?? []
  const events = eventData ?? []
  const { data: routines = [] } = useRoutines()
  const { data: completions = [] } = useRoutineCompletions()
  const { data: slipping = [] } = useSlipping()
  const [showSeason, setShowSeason] = useState(false)

  // The loop day's week (A29): at 00:30 after the week's last day you are still closing that week.
  const clock = new Date()
  const today = loopDayKey(clock)
  const weekStart = startOfWeek(loopNow(clock))
  const weekEnd = addDays(weekStart, 7)
  const lastWeekStart = addDays(weekStart, -7)
  const weekKey = cairoDateKey(weekStart)
  const timeReport = useMemo(() => taskData !== undefined && eventData !== undefined && entries !== undefined
    ? weekPlanVsReal(weekKey, today, eventData, entries, taskData, areas, projects)
    : null, [weekKey, today, eventData, entries, taskData, areas, projects])
  const timeCard = timeReport && <WeekTimeCard weekKey={weekKey} report={timeReport} />

  // Punch item 45: sweep state persists — read this week's events back from the activity
  // spine, and layer the session's own sweeps/verdicts on top (outbox writes land async).
  const { data: reviewEvents = [] } = useReviewEventsThisWeek(weekStart.toISOString())
  const [localSweptAt, setLocalSweptAt] = useState<Map<string, string>>(new Map())
  const [localVerdicts, setLocalVerdicts] = useState<Map<string, SweepVerdict>>(new Map())

  const sweptAt = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of reviewEvents) {
      if (e.event_type !== 'domain.swept') continue
      const w = (e.payload as { week?: string } | null)?.week
      if (w && w !== weekKey) continue
      m.set(e.entity_id, e.created_at)
    }
    for (const [id, t] of localSweptAt) m.set(id, t)
    return m
  }, [reviewEvents, localSweptAt, weekKey])

  const verdicts = useMemo(() => {
    const m = new Map<string, SweepVerdict>()
    for (const e of reviewEvents) {
      if (e.event_type !== 'review.verdict') continue
      const p = e.payload as { week?: string; verdict?: string } | null
      if (p?.week && p.week !== weekKey) continue
      if (p?.verdict && (VERDICTS as string[]).includes(p.verdict)) m.set(e.entity_id, p.verdict as SweepVerdict)
    }
    for (const [id, v] of localVerdicts) m.set(id, v)
    return m
  }, [reviewEvents, localVerdicts, weekKey])

  const activeRoutines = routines.filter((r) => r.active)

  const bloomsThisWeek = doneCount(tasks, weekStart, weekEnd)

  function markDomainSwept(d: Domain) {
    setLocalSweptAt((s) => new Map(s).set(d.id, new Date().toISOString()))
    logReviewEvent(weekStart.toISOString(), 'domain.swept', 'domain', d.id, { week: weekKey })
  }

  function giveVerdict(entityType: 'project' | 'area', id: string, verdict: SweepVerdict) {
    setLocalVerdicts((s) => new Map(s).set(id, verdict))
    logReviewEvent(weekStart.toISOString(), 'review.verdict', entityType, id, { verdict, week: weekKey })
  }

  const openTasks = tasks.filter((t) => t.status === 'todo')
  const looseCount = openTasks.filter((t) => !t.project_id && !t.domain_id && !t.someday).length

  // Nothing to sweep (no domains yet) never blocks closing the week.
  const allSwept = domains.every((d) => sweptAt.has(d.id))
  // Closed this week: the latest close/reopen row for this week wins — Today's prompt reads the same rule.
  const closedAt = useMemo(() => weekClosedAt(reviewEvents, weekKey), [reviewEvents, weekKey])

  function closeWeek() {
    logReviewEvent(weekStart.toISOString(), 'review.week_closed', 'review', weekKey, { week: weekKey })
    toastUndo('Week closed ✿', () => logReviewEvent(weekStart.toISOString(), 'review.week_reopened', 'review', weekKey, { week: weekKey }))
  }
  const currentDomainId = domains.find((d) => !sweptAt.has(d.id))?.id ?? null

  return (
    <div className="wr-page" style={{ maxWidth: isMobile ? undefined : 1000 }}>
      {/* today-scale (Kai 2026-10-22): at 150% on a 1280 window the sweep column was ~210px and its header ran
          into the right column. Below 640px of page the right column goes under it (container query). */}
      <style>{`
        .wr-page { container: wr-page / inline-size; }
        @container wr-page (max-width: 639px) { .wr-grid { grid-template-columns: minmax(0,1fr) !important; } }
      `}</style>
      <div className="wr-grid" style={{ display: isMobile ? 'block' : 'grid', gridTemplateColumns: isMobile ? undefined : 'minmax(0,1fr) 280px', gap: isMobile ? 0 : 40 }}>
        <div style={{ minWidth: 0 }}>
          <SweepHeader domainsSwept={sweptAt.size} domainsTotal={domains.length} allSwept={allSwept} closed={!!closedAt} isMobile={isMobile} weekKey={weekKey} />
          {isMobile && timeCard}

          <div style={{ marginTop: isMobile ? 16 : 26, display: 'flex', flexDirection: 'column', gap: isMobile ? 10 : 14 }}>
            {domains.length === 0 && (
              <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--ink-faint)' }}>
                No domains yet — the sweep walks your domains one by one. <Link to="/settings/organize" style={{ color: 'var(--acc-terra)' }}>Make one in Settings › Organize</Link>, or just close the week.
              </p>
            )}
            {domains.map((d) => (
              <DomainCard
                key={d.id}
                domain={d}
                projects={projects.filter((p) => p.domain_id === d.id && p.status === 'active')}
                areas={areas.filter((a) => a.domain_id === d.id)}
                tasks={tasks}
                state={sweptAt.has(d.id) ? 'swept' : d.id === currentDomainId ? 'current' : 'waiting'}
                sweptTime={sweptAt.get(d.id)}
                verdicts={verdicts}
                onVerdict={giveVerdict}
                onSweep={() => markDomainSwept(d)}
                looseCount={looseCount}
                isMobile={isMobile}
              />
            ))}
          </div>

          {/* The phone had no way to close the week (2026-10-12 parity review). */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: isMobile ? 'flex-end' : 'space-between', marginTop: isMobile ? 20 : 28, paddingTop: 16, borderTop: '1px solid var(--line-dashed)' }}>
            {/* The design's "sweep all three" was its sample count — say the real one. */}
            {!isMobile && domains.length > 0 && !closedAt && <span style={{ fontSize: 'var(--fs-body-s)', color: 'var(--ink-muted)' }}>{domains.length === 1 ? 'Sweep it' : `Sweep all ${domains.length}`} and the frond unfurls flat ✿</span>}
            {closedAt ? (
              <span className="kf-swap-in" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-muted)', minHeight: isMobile ? 44 : undefined, display: 'inline-flex', alignItems: 'center' }}>
                Week closed ✿ · {new Date(closedAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: appZone() })}
              </span>
            ) : (
            <Button type="button" variant={allSwept ? 'cta' : 'secondary'} disabled={!allSwept} onClick={closeWeek}>
              {allSwept ? 'Close the week ✓' : `Close the week · ${sweptAt.size}/${domains.length}`}
            </Button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSeason((s) => !s)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 16,
              width: '100%',
              marginTop: 22,
              background: 'var(--paper-parchment)',
              border: '1px solid var(--line-card)',
              borderRadius: 'var(--radius-card)',
              padding: '15px 18px',
              textDecoration: 'none',
              cursor: 'pointer',
              font: 'inherit',
              textAlign: 'left',
            }}
          >
            <img src={`${A}/fern/full.png`} alt="" style={{ height: 38, filter: 'var(--shadow-drop-sm)' }} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--ink-body)' }}>The season so far</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', marginTop: 3 }}>The numbers behind the week</div>
            </div>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--acc-terra)' }}>{showSeason ? 'Close ↑' : 'Open →'}</span>
          </button>

          {/* T8: the season folds open and shut */}
          <Collapse open={showSeason}>
            <SeasonSoFar tasks={tasks} events={events} routines={routines} completions={completions} domains={domains} projects={projects} weekStart={weekStart} weekEnd={weekEnd} lastWeekStart={lastWeekStart} />
          </Collapse>
        </div>

        {/* Below the sweep on a phone: slipping, routines, blooms and hours were desktop-only. */}
        <RightRail timeCard={isMobile ? null : timeCard} slipping={slipping} onReview={markReviewed} routines={activeRoutines} completions={completions} bloomsThisWeek={bloomsThisWeek} focusedMin={timeReport?.realMin} />
      </div>
    </div>
  )
}

// The Weekly Letter (Review 2a/2b/t4) is DROPPED per Kai's 2026-07-19 ruling — no stub,
// no digest pipeline; the page opens straight into the sweep.

// Effects 2f "weekly flourish": the week's line draws itself left to right, one-shot,
// with a dot popping in per notable day (staggered 900ms) — Effects.dc.html #2f. Punch
// item 45: it fires on COMPLETION (the moment every domain is swept), not on mount —
// the svg only enters the tree once allSwept flips true, which starts the animations.
const WEEK_DOTS: [number, number, string][] = [
  [6, 74, 'var(--acc-blossom)'],
  [76, 44, 'var(--acc-gold-warm)'],
  [138, 60, 'var(--acc-hydrangea)'],
  [200, 30, 'var(--acc-lavender)'],
  [254, 16, 'var(--acc-moss)'],
]

const FLOURISH_KEY = 'kf_week_flourish'
const readFlourish = () => {
  try {
    return localStorage.getItem(FLOURISH_KEY)
  } catch {
    return null
  }
}

function SweepHeader({ domainsSwept, domainsTotal, allSwept, closed, isMobile, weekKey }: { domainsSwept: number; domainsTotal: number; allSwept: boolean; closed: boolean; isMobile: boolean; weekKey: string }) {
  // The frond unfurls as the sweep goes (it was fixed at unfurl2); flat once the week is closed.
  const fern = closed ? 'full' : fernByFraction(domainsTotal ? domainsSwept / domainsTotal : 0)
  const motion = useMotionEnabled()
  // R9: the flourish draws once per week (phones too); a later visit shows it already drawn.
  const [playedFor] = useState(readFlourish)
  const drawNow = motion && allSwept && playedFor !== weekKey
  useEffect(() => {
    if (!drawNow) return
    try {
      localStorage.setItem(FLOURISH_KEY, weekKey)
    } catch {
      /* private mode */
    }
  }, [drawNow, weekKey])
  const [closes, setCloses] = useState({ was: closed, n: 0 })
  if (closes.was !== closed) setCloses({ was: closed, n: closes.n + (closed ? 1 : 0) })
  const weekNumber = Math.ceil((Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / 604_800_000)
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: isMobile ? 'center' : 'flex-end', justifyContent: 'space-between', gap: isMobile ? '8px 20px' : 20 }}>
      <style>{`
        @keyframes weekLine { from { stroke-dashoffset: 220 } to { stroke-dashoffset: 0 } }
        @keyframes weekDot { 0%, 60% { transform: scale(0); opacity: 0 } 80% { transform: scale(1.3); opacity: 1 } 100% { transform: scale(1); opacity: 1 } }
        /* X1 Effects 2i — ink bleed, review prose only: text sharpens from a soft blur. */
        @keyframes kfInkBleed { from { opacity: 0; filter: blur(4px) } to { opacity: 1; filter: none } }
        .motion-on .kf-ink { animation: kfInkBleed 480ms var(--ease-out) both; }
      `}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 11 : 14 }}>
        {/* R9: the frond cross-fades as it unfurls, and blooms once when the week closes */}
        <span style={{ position: 'relative', display: 'inline-flex', flex: 'none' }}>
          {motion && closes.n > 0 && closed && <span key={closes.n} className="kf-bloom kf-bloom-once" data-week-bloom style={{ inset: -12 }} />}
          <StageImg src={`${A}/fern/${fern}.png`} alt="" style={{ height: isMobile ? 38 : 54, filter: 'var(--shadow-drop-sm)' }} />
        </span>
        <div>
          <FieldLabel>Weekly Review · week {weekNumber}</FieldLabel>
          <h1 style={{ margin: '3px 0 0', fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 40, lineHeight: 1, letterSpacing: 'var(--ls-display)', color: 'var(--ink-body)' }}>The sweep</h1>
        </div>
      </div>
      {motion && allSwept && (
        <svg data-flourish={drawNow ? 'draw' : 'still'} viewBox="0 0 260 96" style={{ width: isMobile ? 104 : 130, height: isMobile ? 38 : 48, overflow: 'visible' }}>
          <path d="M6,74 C36,70 48,40 76,44 C104,48 112,66 138,60 C164,54 172,26 200,30 C222,33 236,20 254,16" fill="none" stroke="var(--acc-moss)" strokeWidth="1.5" strokeDasharray="220" style={drawNow ? { animation: 'weekLine 2.2s ease-in-out' } : undefined} />
          {/* R9: a dot every 0.5s, so the last lands with the line (it popped at 3.6s at 0.9s apart) */}
          {WEEK_DOTS.map(([cx, cy, fill], i) => (
            <circle key={i} cx={cx} cy={cy} r="3.5" fill={fill} style={{ transformOrigin: `${cx}px ${cy}px`, animation: drawNow ? `weekDot 200ms ease-out ${i * 0.5}s both` : undefined }} />
          ))}
        </svg>
      )}
      <div style={{ textAlign: 'right' }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--acc-buttercream-text)' }}>{domainsSwept} of {domainsTotal} domains swept</span>
      </div>
    </div>
  )
}

// `.fhelp` — Review.dc.html's small mono helper text
function FHelp({ children }: { children: ReactNode }) {
  return <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>{children}</span>
}

/** "touched Tue" for fresh rows, "quiet N days" past a week — from the newest updated_at
 * among the row's tasks (falling back to the project/area's own stamp). */
function touchedLabel(rowTasks: Task[], fallbackIso: string): string {
  const last = [fallbackIso, ...rowTasks.map((t) => t.updated_at)].sort().at(-1)!
  const days = Math.max(0, Math.floor((Date.now() - new Date(last).getTime()) / 86_400_000))
  if (days < 7) return `touched ${new Date(last).toLocaleDateString('en-US', { weekday: 'short', timeZone: appZone() })}`
  return `quiet ${days} days`
}

function countsLine(projectCount: number, areaCount: number, openCount: number): string {
  const parts: string[] = []
  if (projectCount > 0) parts.push(`${projectCount} project${projectCount === 1 ? '' : 's'}`)
  if (areaCount > 0) parts.push(`${areaCount} area${areaCount === 1 ? '' : 's'}`)
  parts.push(`${openCount} open task${openCount === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

const CHIP_BASE: CSSProperties = {
  whiteSpace: 'nowrap', // "STILL / MOVING" wrapped inside the chip on a phone
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-meta)',
  padding: '4px 9px',
  borderRadius: 999,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  background: 'none',
  border: 'none',
  cursor: 'pointer',
}

/** One row of the expanded (current) domain card — Review.dc.html 1a lines ~695-711:
 * dot · name · "N open · touched Tue" · verdict chips. A chosen verdict stays highlighted;
 * the other chips dim but remain clickable so a verdict can be revised. */
function SweepRow({
  dot,
  name,
  open,
  touched,
  verdict,
  onVerdict,
  last,
}: {
  dot: string
  name: string
  open: number
  touched: string
  verdict: SweepVerdict | undefined
  onVerdict: (v: SweepVerdict) => void
  last?: boolean
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '8px 2px', borderBottom: last ? 'none' : '1px solid var(--line-dashed)', flexWrap: 'wrap' }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot, flex: 'none' }} />
      <span style={{ fontSize: 13.5, color: 'var(--ink-body)' }}><EmojiText text={name} /></span>
      <FHelp>{open} open · {touched}</FHelp>
      <span style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {VERDICTS.map((v) => (
          <button
            key={v}
            type="button"
            className="kf-hit"
            aria-pressed={verdict === v}
            onClick={() => onVerdict(v)}
            style={{ ...CHIP_BASE, ...VERDICT_STYLE[v], ...(verdict === v ? VERDICT_ON : null) }}
          >
            {v.charAt(0).toUpperCase() + v.slice(1)}
          </button>
        ))}
      </span>
    </div>
  )
}

/** The sweep list — one SweepRow per project/area plus the loose-task line. Shared by the
 * current domain's card and (J-27) a re-opened swept domain. */
function SweepList({
  projects,
  areas,
  tasks,
  verdicts,
  onVerdict,
  looseCount,
  style,
}: {
  projects: Project[]
  areas: Area[]
  tasks: Task[]
  verdicts: Map<string, SweepVerdict>
  onVerdict: (entityType: 'project' | 'area', id: string, verdict: SweepVerdict) => void
  looseCount: number
  style?: CSSProperties
}) {
  return (
    <div style={{ borderTop: '1px solid var(--line-dashed)', paddingTop: 4, ...style }}>
      {projects.map((p, i) => (
        <SweepRow
          key={p.id}
          dot={p.color || 'var(--acc-moss)'}
          name={p.name}
          open={tasks.filter((t) => t.project_id === p.id && t.status === 'todo').length}
          touched={touchedLabel(tasks.filter((t) => t.project_id === p.id), p.updated_at)}
          verdict={verdicts.get(p.id)}
          onVerdict={(v) => onVerdict('project', p.id, v)}
          last={areas.length === 0 && looseCount === 0 && i === projects.length - 1}
        />
      ))}
      {areas.map((a, i) => (
        <SweepRow
          key={a.id}
          dot={a.color || 'var(--acc-lavender)'}
          name={`Area · ${a.name}`}
          open={tasks.filter((t) => t.area_id === a.id && t.status === 'todo').length}
          touched={touchedLabel(tasks.filter((t) => t.area_id === a.id), a.updated_at)}
          verdict={verdicts.get(a.id)}
          onVerdict={(v) => onVerdict('area', a.id, v)}
          last={looseCount === 0 && i === areas.length - 1}
        />
      ))}
      {projects.length === 0 && areas.length === 0 && looseCount === 0 && (
        <p style={{ fontSize: 12.5, color: 'var(--ink-faint)', margin: 0, padding: '8px 2px' }}>Nothing here to sweep.</p>
      )}
      {looseCount > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '8px 2px' }}>
          <span style={{ fontSize: 13, color: 'var(--ink-faint)', fontStyle: 'italic' }}>{looseCount} loose task{looseCount === 1 ? '' : 's'} with no home</span>
          <span style={{ marginLeft: 'auto' }}>
            <Link to="/tasks?list=today" style={{ ...CHIP_BASE, border: '1px dashed var(--line-control)', color: 'var(--ink-body)', textDecoration: 'none' }}>Sort them →</Link>
          </span>
        </div>
      )}
    </div>
  )
}

function DomainCard({
  domain,
  projects,
  areas,
  tasks,
  state,
  sweptTime,
  verdicts,
  onVerdict,
  onSweep,
  looseCount,
  isMobile,
}: {
  domain: Domain
  projects: Project[]
  areas: Area[]
  tasks: Task[]
  state: 'swept' | 'current' | 'waiting'
  sweptTime: string | undefined
  verdicts: Map<string, SweepVerdict>
  onVerdict: (entityType: 'project' | 'area', id: string, verdict: SweepVerdict) => void
  onSweep: () => void
  looseCount: number
  isMobile: boolean
}) {
  // J-27 (Kai, 2026-07-29): "I should be able to open a swept one so I can edit the sweeping I've
  // done." A swept domain folds to its summary row; pressing the row re-opens the same sweep list
  // with every verdict still editable (each change logs a fresh review.verdict — the latest wins).
  const [reopened, setReopened] = useState(false)
  const projectIds = new Set(projects.map((p) => p.id))
  const open = tasks.filter((t) => t.status === 'todo' && (t.domain_id === domain.id || (t.project_id && projectIds.has(t.project_id))))
  const counts = countsLine(projects.length, areas.length, open.length)
  const sweepList = (style?: CSSProperties) => (
    <SweepList projects={projects} areas={areas} tasks={tasks} verdicts={verdicts} onVerdict={onVerdict} looseCount={looseCount} style={style} />
  )

  if (state === 'swept') {
    const time = sweptTime ? new Date(sweptTime).toLocaleTimeString('en-US', { ...clockOptions(), timeZone: appZone() }) : ''
    return (
      <div style={{ background: 'var(--paper-bone)', border: '1px solid var(--line-solid)', borderRadius: 'var(--radius-card)', opacity: reopened ? 1 : 0.85 }}>
        {/* J-27: the summary row itself is the toggle — same look as before, plus a ▾/▴ hint. */}
        <button
          type="button"
          aria-expanded={reopened}
          title={reopened ? 'Fold this sweep back' : 'Re-open this sweep'}
          onClick={() => setReopened((o) => !o)}
          style={{ width: '100%', minHeight: 44, padding: '14px 17px', display: 'flex', alignItems: 'center', gap: 11, background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}
        >
          <span style={{ width: 17, height: 17, borderRadius: 'var(--radius-check)', background: 'var(--sig-done)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
            <span style={{ color: 'var(--text-on-accent)', fontSize: 'var(--fs-meta)' }}>✓</span>
          </span>
          <span style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--ink-muted)' }}>{domain.name}</span>
          <FHelp>{counts}</FHelp>
          <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--acc-sage-text)', whiteSpace: 'nowrap' }}>
            Swept{time ? ` ${time}` : ''} {reopened ? '▴' : '▾'}
          </span>
        </button>
        {/* T8: re-opening a swept domain eases its sweep list open (and folds it back) */}
        <Collapse open={reopened}>
          <div style={{ padding: isMobile ? '0 14px 14px' : '0 18px 16px' }}>
            {sweepList()}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <Button type="button" variant="secondary" onClick={() => setReopened(false)}>
                Fold it back ↑
              </Button>
            </div>
          </div>
        </Collapse>
      </div>
    )
  }

  if (state === 'waiting') {
    return (
      <div style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '14px 17px', display: 'flex', alignItems: 'center', gap: 11 }}>
        <span style={{ width: 17, height: 17, border: '1.5px solid var(--check-border)', borderRadius: 'var(--radius-check)', flex: 'none' }} />
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--ink-body)' }}>{domain.name}</span>
        <FHelp>{counts}</FHelp>
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>Up next</span>
      </div>
    )
  }

  // current — the expanded sweep card, Review.dc.html 1a "domain 2 — current, expanded". A tool card
  // (B D3/D4/D7): 16 corners, flat, no tape or tilt.
  return (
    <div style={{ position: 'relative', background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: isMobile ? 14 : '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
        <span style={{ width: 17, height: 17, border: '1.5px solid var(--check-border)', borderRadius: 'var(--radius-check)', flex: 'none' }} />
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 600, color: 'var(--ink-body)' }}>{domain.name}</span>
        <FHelp>{counts}</FHelp>
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--acc-buttercream-text)' }}>Sweeping…</span>
      </div>
      {sweepList({ marginTop: 12 })}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <Button type="button" onClick={onSweep}>
          Mark {domain.name} swept
        </Button>
      </div>
    </div>
  )
}

const weekDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function WeekTimeCard({ weekKey, report }: { weekKey: string; report: ReturnType<typeof weekPlanVsReal> }) {
  const dates = weekDate.formatRange(new Date(weekKey), new Date(addDaysToKey(weekKey, 6)))
  const { plannedMin, realMin, runsLong, kinds } = report
  return (
    <section className="wr-time-card" aria-label="This week's time">
      <SectionLabel action={<span className="wr-time-dates">{dates}</span>}>This week's time</SectionLabel>
      {plannedMin === 0 && realMin === 0 ? (
        <p className="wr-time-note">Nothing planned or focused yet this week.</p>
      ) : (
        <>
          <div className="wr-time-totals">
            <div role="img" aria-label={`${spokenSpan(plannedMin)} planned`}><strong>{span(Math.round(plannedMin))}</strong><span>planned</span></div>
            <div role="img" aria-label={`${spokenSpan(realMin)} focused`}><strong>{span(Math.round(realMin))}</strong><span>focused</span></div>
          </div>
          {runsLong && (
            <div className="wr-time-long">
              <b>Runs long: <bdi dir="auto"><EmojiText text={runsLong.name} /></bdi></b>
              <small role="img" aria-label={`Planned ${spokenSpan(runsLong.plannedMin)}, took ${spokenSpan(runsLong.realMin)}`}>planned {span(Math.round(runsLong.plannedMin))}, took {span(Math.round(runsLong.realMin))}</small>
            </div>
          )}
          {kinds.length > 0 && (
            <div className="wr-time-kinds">
              <div className="wr-time-note" aria-hidden="true"><span /><span>planned → focused</span></div>
              {kinds.map((kind) => (
                <div key={kind.id}>
                  <span dir="auto"><EmojiText text={kind.name} /></span>
                  <span role="img" aria-label={`${spokenSpan(kind.plannedMin)} planned, ${spokenSpan(kind.realMin)} focused`}>{span(Math.round(kind.plannedMin))} → {span(Math.round(kind.realMin))}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function RightRail({
  timeCard,
  slipping,
  onReview,
  routines,
  completions,
  bloomsThisWeek,
  focusedMin,
}: {
  timeCard: ReactNode
  slipping: ReturnType<typeof useSlipping>['data']
  onReview: (row: NonNullable<ReturnType<typeof useSlipping>['data']>[number]) => void
  routines: Routine[]
  completions: RoutineCompletion[]
  bloomsThisWeek: number
  focusedMin?: number
}) {
  const rows = slipping ?? []
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, paddingTop: 8 }}>
      {timeCard}
      <div>
        <RailLabel label="Slipping" count={rows.length} />
        {rows.length === 0 ? (
          <p style={{ fontSize: 12.5, color: 'var(--ink-faint)', marginTop: 8 }}>Nothing slipping.</p>
        ) : (
          rows.slice(0, 3).map((row) => (
            // Motion 3e (WB-1): id is how markReviewed() finds the card to slide it out.
            <div key={`${row.entity_type}-${row.entity_id}`} id={`slipping-${row.entity_type}:${row.entity_id}`} style={{ marginTop: 8, background: 'color-mix(in srgb, var(--acc-terra) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--acc-terra) 25%, transparent)', borderRadius: 'var(--radius-card)', padding: '12px 14px' }}>
              <div style={{ fontSize: 13.5, color: 'var(--ink-body)' }}>{row.entity_name}</div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>{Math.floor(row.days_since)} days untouched</span>
                <Button type="button" variant="ghost" onClick={() => onReview(row)}>
                  Reviewed
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      <div>
        <RailLabel label="Streaks" />
        {routines.length === 0 ? (
          <p style={{ fontSize: 12.5, color: 'var(--ink-faint)', marginTop: 8 }}>No routines yet.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
            {routines.slice(0, 3).map((r, i) => {
              const dates = completions.filter((c) => c.routine_id === r.id).map((c) => c.completed_on)
              const { current: c, best: b } = computeStreak(dates, r.cadence)
              return (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderBottom: i < 2 ? '1px solid var(--line-dashed)' : 'none' }}>
                  <span style={{ fontSize: 13, color: 'var(--ink-body)' }}>{r.name}</span>
                  <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--sig-streak)' }}>🔥 {c} · best {b}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div>
        <RailLabel label="Week in petals" />
        <div style={{ marginTop: 10, background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '13px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 500, color: 'var(--ink-body)' }}>{bloomsThisWeek}</span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>{bloomsThisWeek === 1 ? 'task' : 'tasks'} done</span>
            {focusedMin !== undefined && <span role="img" aria-label={`${spokenSpan(focusedMin)} focused`} style={{ marginLeft: 'auto', fontFamily: 'var(--font-display)', fontSize: 'var(--fs-display-m)', fontWeight: 500, color: 'var(--ink-body)' }}>
              {span(Math.round(focusedMin))}<span style={{ fontSize: 'var(--fs-body-s)', color: 'var(--ink-faint)' }}> focused</span>
            </span>}
          </div>
        </div>
        <div className="kf-ink" style={{ marginTop: 10, fontSize: 'var(--fs-body-s)', lineHeight: 1.45, color: 'var(--ink-muted)' }}>No numbers to chase — just look once, honestly, then close the week</div>
      </div>
    </div>
  )
}

/** B D6: the kit section label, a quiet count on the right. */
function RailLabel({ label, count }: { label: string; count?: number }) {
  return <SectionLabel action={count != null && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--ink-muted)' }}>{count}</span>}>{label}</SectionLabel>
}

// ── "The season so far", redone (3c) — supersedes 2c's plainer trend chart. ──
function SeasonSoFar({
  tasks,
  events,
  routines,
  completions,
  domains,
  projects,
  weekStart,
  weekEnd,
  lastWeekStart,
}: {
  tasks: Task[]
  events: CalendarEvent[]
  routines: Routine[]
  completions: RoutineCompletion[]
  domains: Domain[]
  projects: Project[]
  weekStart: Date
  weekEnd: Date
  lastWeekStart: Date
}) {
  const tasksById = new Map(tasks.map((t) => [t.id, t]))
  const hoursByDomain = domains.map((d) => ({
    name: d.name,
    thisWeek: eventHours(events, tasksById, weekStart, weekEnd, (t) => t.domain_id === d.id),
    lastWeek: eventHours(events, tasksById, lastWeekStart, weekStart, (t) => t.domain_id === d.id),
  }))
  const maxScale = Math.max(20, ...hoursByDomain.map((h) => h.thisWeek))

  const hoursByProject = projects
    .map((p) => ({ name: p.name, hours: eventHours(events, tasksById, weekStart, weekEnd, (t) => t.project_id === p.id) }))
    .filter((p) => p.hours > 0)
    .sort((a, b) => b.hours - a.hours)
  const totalProjectHours = hoursByProject.reduce((s, p) => s + p.hours, 0)
  const topProjects = hoursByProject.slice(0, 5)
  const restHours = totalProjectHours - topProjects.reduce((s, p) => s + p.hours, 0)

  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(weekStart, -7 * (7 - i))
    const end = addDays(start, 7)
    const weekNo = Math.ceil((start.getTime() - new Date(start.getFullYear(), 0, 1).getTime()) / 604_800_000) + 1
    return { label: `W${weekNo}`, hours: eventHours(events, tasksById, start, end) }
  })
  const maxTrend = Math.max(20, ...weeks.map((w) => w.hours))
  const pathPoints = weeks.map((w, i) => ({ x: 18 + i * 32, y: 82 - (w.hours / maxTrend) * 66 }))
  const linePath = pathPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y.toFixed(1)}`).join(' ')
  const lastPoint = pathPoints[pathPoints.length - 1]

  const bloomsThisWeek = doneCount(tasks, weekStart, weekEnd)
  const bloomsLastWeek = doneCount(tasks, lastWeekStart, weekStart)

  const topRoutines = routines.filter((r) => r.active).slice(0, 3)

  return (
    <div style={{ marginTop: 22, background: 'var(--paper-linen)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '20px 22px' }}>
      {/* Polish F2b: 3c draws these four widgets 2×2 on an 880px card. Beside the sidebar and the
          right rail at 1280 (and on a phone) each widget got ~194px, and the 30 routine cells
          crushed to 0–1px. The widgets now wrap to one column when two can't each keep 260px,
          and a trellis row whose card is too narrow puts its 30 cells on their own full-width
          line under the name and % instead of shrinking them (all 30 days stay — the % beside
          them counts the same 30). */}
      <style>{`
        .kf-season-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 16px; margin-top: 18px; }
        .kf-trellis-card { container-type: inline-size; }
        .kf-trellis-row { display: grid; grid-template-columns: 62px minmax(0, 1fr) auto; align-items: center; column-gap: 10px; row-gap: 6px; }
        .kf-trellis-cells { display: grid; grid-template-columns: repeat(30, 1fr); gap: 2px; }
        @container (max-width: 320px) {
          .kf-trellis-row { grid-template-columns: minmax(0, 1fr) auto; }
          .kf-trellis-row .kf-trellis-cells { grid-row: 2; grid-column: 1 / -1; }
        }
      `}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
        <img src={`${A}/fern/full.png`} alt="" style={{ height: 30, filter: 'var(--shadow-drop-sm)' }} />
        <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 500, color: 'var(--ink-body)' }}>The season so far</h2>
      </div>

      <div className="kf-season-grid">
        <div style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 18px' }}>
          <FieldLabel>Hours by area</FieldLabel>
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 11 }}>
            {hoursByDomain.length === 0 && <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: 0 }}>No domains yet.</p>}
            {hoursByDomain.map((h) => (
              <div key={h.name}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{h.name}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>
                    {Math.round(h.thisWeek)}h {h.thisWeek !== h.lastWeek && <span style={{ color: h.thisWeek > h.lastWeek ? 'var(--acc-sage-text)' : 'var(--ink-faint)' }}>({h.thisWeek > h.lastWeek ? '+' : ''}{Math.round(h.thisWeek - h.lastWeek)})</span>}
                  </span>
                </div>
                <div style={{ position: 'relative', height: 9 }}>
                  <span style={{ position: 'absolute', left: 0, top: 2, bottom: 2, width: `${Math.min(100, (h.lastWeek / maxScale) * 100)}%`, border: '1px dashed var(--ink-hairline)', borderRadius: 2, opacity: 0.5 }} />
                  <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(100, (h.thisWeek / maxScale) * 100)}%`, background: 'var(--acc-sage)', borderRadius: 2, opacity: 0.85 }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 18px' }}>
          <FieldLabel>Focus trend · last 8 weeks</FieldLabel>
          <div style={{ position: 'relative', marginTop: 12, height: 104 }}>
            <img src={`${A}/fern/coil.png`} alt="" style={{ position: 'absolute', left: 4, bottom: 12, height: 26, opacity: 0.72, transform: 'rotate(-6deg)' }} />
            <svg viewBox="0 0 268 104" preserveAspectRatio="none" style={{ position: 'absolute', left: 22, right: 6, top: 0, width: 'calc(100% - 28px)', height: '100%', overflow: 'visible' }}>
              <line x1="6" y1="84" x2="262" y2="84" stroke="var(--line-dashed)" strokeWidth="1" strokeDasharray="2 3" />
              <path d={`${linePath} L${lastPoint.x},84 L18,84 Z`} fill="color-mix(in srgb, var(--acc-moss) 13%, transparent)" />
              <path d={linePath} fill="none" stroke="var(--acc-sage)" strokeWidth="2.2" strokeLinecap="round" />
              {pathPoints.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r="2.4" fill="var(--acc-sage)" />
              ))}
            </svg>
            <img src={`${A}/cherry/half-right.png`} alt="" style={{ position: 'absolute', right: -2, top: Math.max(-8, lastPoint.y - 30), height: 38, filter: 'var(--shadow-drop-sm)' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 4px 0 22px', fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>
            {weeks.map((w, i) => (
              <span key={w.label} style={i === weeks.length - 1 ? { color: 'var(--acc-terra)' } : undefined}>{w.label}</span>
            ))}
          </div>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--ink-muted)', marginTop: 6 }}>
            This week's {weeks[7].hours >= 20 ? 'in full bloom' : 'a bud'} — {Math.round(weeks[7].hours)}h in, still opening ✿
          </div>
        </div>

        <div className="kf-trellis-card" style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 18px' }}>
          <FieldLabel>Routine consistency · last 30 days</FieldLabel>
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {topRoutines.length === 0 && <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: 0 }}>No routines yet.</p>}
            {topRoutines.map((r) => {
              const dates = completions.filter((c) => c.routine_id === r.id).map((c) => c.completed_on)
              // Polish D: days before the routine was planted are "off", not misses — in the
              // trellis and in the rate beside it (same `since` as Routines' own trellis).
              const since = routineStartKey(r.created_at, dates)
              const days = computeTrellisDays(dates, r.cadence, 30, new Date(), since)
              const rate = completionRate(dates, r.cadence, 30, new Date(), since)
              return (
                <div key={r.id} className="kf-trellis-row">
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)', minWidth: 0, overflowWrap: 'anywhere' }}>{r.name}</span>
                  <div className="kf-trellis-cells">
                    {days.map((d) => (
                      <span
                        key={d.key}
                        style={{
                          aspectRatio: '1',
                          borderRadius: 1.5,
                          background: d.state === 'grew' ? 'var(--acc-sage)' : d.state === 'rained' ? 'var(--acc-buttercream)' : d.state === 'broke' ? 'var(--line-card)' : 'transparent',
                        }}
                      />
                    ))}
                  </div>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', textAlign: 'right' }}>{rate}%</span>
                </div>
              )
            })}
          </div>
        </div>

        <div style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column' }}>
          <FieldLabel>Blooms this week</FieldLabel>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 16, paddingTop: 8 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 58, fontWeight: 500, color: 'var(--ink-body)', lineHeight: 1 }}>{bloomsThisWeek}</div>
            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>Last week · {bloomsLastWeek}</div>
              <div style={{ marginTop: 4, fontSize: 'var(--fs-caption)', color: 'var(--ink-muted)' }}>
                {bloomsThisWeek === bloomsLastWeek ? 'Holding steady ✿' : bloomsThisWeek > bloomsLastWeek ? `${bloomsThisWeek - bloomsLastWeek} more petals down ✿` : `${bloomsLastWeek - bloomsThisWeek} fewer this week`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {topProjects.length > 0 && (
        <div style={{ background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', padding: '16px 18px', marginTop: 16 }}>
          <FieldLabel>Hours per project · this week · {Math.round(totalProjectHours)}h total</FieldLabel>
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 9 }}>
            {topProjects.map((p) => (
              <div key={p.name} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ width: 150, fontSize: 12.5, color: 'var(--ink-muted)', flex: 'none' }}><EmojiText text={p.name} /></span>
                <div style={{ flex: 1, height: 11, position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(100, (p.hours / totalProjectHours) * 100)}%`, background: 'var(--acc-lavender-deep)', borderRadius: 2, opacity: 0.8 }} />
                </div>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', width: 34, textAlign: 'right', flex: 'none' }}>{Math.round(p.hours)}h</span>
              </div>
            ))}
            {restHours > 0.1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, opacity: 0.55 }}>
                <span style={{ width: 150, fontSize: 'var(--fs-caption)', color: 'var(--ink-faint)', flex: 'none' }}>Everything else</span>
                <div style={{ flex: 1, height: 11, position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(100, (restHours / totalProjectHours) * 100)}%`, background: 'var(--ink-hairline)', borderRadius: 2, opacity: 0.6 }} />
                </div>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', width: 34, textAlign: 'right', flex: 'none' }}>{Math.round(restHours)}h</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
