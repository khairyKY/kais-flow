import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DayWeight } from '../lib/dayWeight'
import { queryClient } from '../lib/queryClient'
import type { Task } from '../lib/types'
import { Top3Head } from '../features/today/PhoneHome'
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

  function Plan({ draft }: { draft?: boolean }) {
    const plan = useWeekPlan(day, date, draft ? { picks: [goal.id, pick.id], goalId: goal.id } : undefined, true)
    return plan && <>
      <WeekBars bars={plan.bars} selected={day} />
      <WeekPlanOffer plan={plan} day={day} />
      <output>{plan.stillCurrent() ? 'Current plan' : 'Stale plan'}</output>
    </>
  }

  const render = (draft?: boolean) => renderToStaticMarkup(<QueryClientProvider client={queryClient}><Plan draft={draft} /></QueryClientProvider>)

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
  const render = (warn: boolean, showFree = false, open = false) => renderToStaticMarkup(<MemoryRouter>
    <Top3Head weight={{ ...weight, booked: 660, over: 60 }} warn={warn} showFree={showFree} open={open} canMovePick={false} onToggle={() => {}} />
  </MemoryRouter>)

  it('names overload when free time is hidden and keeps the heading quiet once everything is done', () => {
    expect(render(true)).toContain('Overloaded')
    expect(render(true)).toContain('planned today')
    expect(render(false)).not.toContain('Overloaded')
    expect(render(false, true)).not.toContain('more than today can fit')
    expect(render(true, true, true)).not.toContain('Move a pick to tomorrow')
  })
})
