import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DayWeight } from '../lib/dayWeight'
import { queryClient } from '../lib/queryClient'
import type { Task } from '../lib/types'
import { Top3Head } from '../features/today/PhoneHome'
import { todayLoadChip } from '../features/today/dayPhase'
import { useWeekPlan } from '../features/today/useWeekPlan'
import { WeekPlanOffer } from '../features/today/WeekPlanOffer'
import { PlannedHours, WeekBars } from './WeekBars'

vi.mock('../lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: vi.fn() } } }))
vi.mock('../features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'owner' } } }) }))

const day = '2027-01-02'
const weight: DayWeight = { booked: 570, guessed: 3, grade: 'overloaded', reasons: { examToday: false, examTomorrow: true } }
const bars = [
  { day, weight },
  { day: '2027-01-03', weight: { ...weight, booked: 780, reasons: { examToday: true, examTomorrow: false } } },
]

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('WeekBars', () => {
  it('exposes the grade, exam and selected date without relying on color', () => {
    const html = renderToStaticMarkup(<WeekBars bars={bars} selected={day} onSelect={() => {}} />)
    expect(html).toContain('aria-label="Saturday, 9.5 hours, overloaded, exam the next day"')
    expect(html).toContain('aria-label="Sunday, 13 hours, overloaded, exam that day"')
    expect(html).toContain('Exam<b>!</b></span><span class="week-bar-track"')
    expect(html).toContain('aria-current="date"')
    expect(html.match(/<button /g)).toHaveLength(2)
    expect(html).toContain('scaleY(1)')
  })

  it('renders a static overview with Arabic weekday names for a ritual', () => {
    const html = renderToStaticMarkup(<WeekBars bars={bars} selected={day} locale="ar" />)
    expect(html).toContain('السبت')
    expect(html.match(/role="img"/g)).toHaveLength(2)
    expect(html).not.toContain('<button')
    expect(renderToStaticMarkup(<PlannedHours weight={weight} />)).toContain('3 tasks counted as 30 min')
    expect(renderToStaticMarkup(<PlannedHours weight={weight} />)).toContain('exam the next day')
  })
})

describe('week plan offers', () => {
  const date = new Date('2027-01-01T14:00:00Z')
  const seedsKey = ['activity_log', 'ritual_seeds']
  const goal = { id: 'goal', title: 'The seeded goal', user_id: 'owner', status: 'todo', duration_min: 120 } as Task
  const pick = { ...goal, id: 'pick', title: 'Second seeded pick', duration_min: 90 }

  function setup(withSeeds = true) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(date)
    queryClient.setQueryData(['tasks'], [goal, pick])
    queryClient.setQueryData(['calendar_events'], [{
      id: 'busy', title: 'Studio time', starts_at: '2027-01-02T08:00:00Z', ends_at: '2027-01-02T18:00:00Z',
      all_day: false, busy: true,
    }])
    if (withSeeds) queryClient.setQueryData(seedsKey, [goal, pick].map((task) => ({
      entity_id: task.id, event_type: 'ritual.seeded', payload: { for_date: day },
    })))
    for (const key of [['tasks'], ['calendar_events'], seedsKey]) {
      queryClient.getQueryCache().find({ queryKey: key })?.setState({ status: 'error', error: new Error('offline') })
    }
  }

  function Plan({ draft }: { draft?: boolean | 'shutdown' }) {
    const plan = useWeekPlan(day, date, draft ? {
      picks: [goal.id, pick.id], goalId: goal.id, carryOverFrom: draft === 'shutdown' ? '2027-01-01' : undefined,
    } : undefined, true)
    return plan && <>
      <WeekBars bars={plan.bars} selected={day} />
      <WeekPlanOffer plan={plan} day={day} />
      <output>{plan.stillCurrent() ? 'Current plan' : 'Stale plan'}</output>
    </>
  }

  const render = (draft?: boolean | 'shutdown') => renderToStaticMarkup(<QueryClientProvider client={queryClient}><Plan draft={draft} /></QueryClientProvider>)

  it('keeps the future goal fixed and can move another seed using data from failed refetches', () => {
    setup()
    const html = render()
    expect(html).toContain('Current plan')
    expect(html).toContain('Second seeded pick')
    expect(html).not.toContain('The seeded goal')
    expect(html).toContain('the lightest day')
  })

  it('shows the bars while the seed rows are unavailable and holds back the offer', () => {
    setup(false)
    const html = render()
    expect(html).toContain('Planned hours for seven days')
    expect(html).not.toContain('week-offer')
  })

  it('includes unsaved stars in tomorrow’s draft and says when a move takes one out of the Top 3', () => {
    setup()
    queryClient.setQueryData(seedsKey, [])
    expect(render()).not.toContain('Second seeded pick')
    const html = render(true)
    expect(html).toContain('Second seeded pick')
    expect(html).toContain('Top 3.')
    expect(html).toContain('It gets a date')
  })

  it('can offer a leftover starred for tomorrow even when it was today’s goal and is the old seed goal', () => {
    setup()
    queryClient.setQueryData(['tasks'], [goal, { ...pick, top3: true, due_at: '2027-01-01T09:00:00Z' }])
    queryClient.setQueryData(seedsKey, [{ entity_id: pick.id, event_type: 'ritual.seeded', payload: { for_date: day } }])
    queryClient.setQueryData(['calendar_events'], [
      { id: 'today-block', task_id: pick.id, type: 'task', source: 'native', title: pick.title, starts_at: '2027-01-01T08:00:00Z', ends_at: '2027-01-01T09:30:00Z' },
      { id: 'busy', title: 'Studio time', starts_at: '2027-01-02T08:00:00Z', ends_at: '2027-01-02T12:00:00Z', all_day: false, busy: true },
    ])
    expect(render('shutdown')).toContain('Saturday is heavy')
    expect(render('shutdown')).toContain('Second seeded pick')
    expect(render('shutdown')).not.toContain('The seeded goal')
  })

  it('names an off-strip destination by date and calls it lighter when another day has fewer hours', () => {
    setup()
    queryClient.setQueryData(['tasks'], [goal, { ...pick, due_at: '2027-01-08T17:00:00Z' }])
    queryClient.setQueryData(['calendar_events'], [
      { id: 'busy', title: 'Studio time', starts_at: '2027-01-02T08:00:00Z', ends_at: '2027-01-02T18:00:00Z' },
      { id: 'pick-block', title: pick.title, task_id: pick.id, type: 'task', source: 'native', starts_at: '2027-01-02T18:00:00Z', ends_at: '2027-01-02T19:30:00Z' },
      ...[3, 4, 5, 6, 7].map((date) => ({
        id: `booking-${date}`, title: 'Check-in', starts_at: `2027-01-0${date}T10:00:00Z`, ends_at: `2027-01-0${date}T10:30:00Z`,
      })),
      { id: 'no-gap', title: 'Sleep', starts_at: '2027-01-08T00:00:00Z', ends_at: '2027-01-09T00:00:00Z' },
    ])
    const html = render()
    expect(html).toContain('Fri, Jan 8, a lighter day')
    expect(html).toContain('It moves as a date only, no free time that day.')
    expect(html).not.toContain('h planned')
  })

  it('keeps plain-view dismissals out of the draft and hides a kept offer when there is no move', () => {
    setup()
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === `kf.week-plan.keep.owner.${day}` ? '810' : null })
    expect(render()).not.toContain('week-offer')
    expect(render(true)).toContain('Second seeded pick')

    queryClient.setQueryData(['tasks'], [goal])
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === `kf.week-plan.keep.owner.${day}` ? '700' : null })
    expect(render()).not.toContain('Everything here is fixed')
  })
})

describe('Top 3 load', () => {
  const loaded = { ...weight, booked: 480, over: 150 }
  const render = (phase: 'day' | 'evening' | 'closed', showFree = false, open = false) => renderToStaticMarkup(<MemoryRouter>
    <Top3Head weight={loaded} chip={todayLoadChip(loaded, phase)} showFree={showFree} open={open} canMovePick={false} onToggle={() => {}} />
  </MemoryRouter>)

  it('names overload when free time is hidden and keeps the heading quiet once everything is done', () => {
    expect(render('evening')).toContain('Overloaded: 8 h today · exam tomorrow')
    expect(render('evening')).toContain('planned today')
    expect(render('closed')).not.toContain('Overloaded')
    expect(todayLoadChip({ ...loaded, grade: 'heavy' }, 'evening')).toBeNull()
    expect(todayLoadChip({ ...loaded, grade: 'manageable', over: 30 }, 'day')).toBe('30m more than today can fit')
    expect(render('day', true, true)).toContain('Overloaded: 2h 30m over')
    expect(render('day', true, true)).not.toContain('Move a pick to tomorrow')
  })
})
