import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DayWeight } from '../lib/dayWeight'
import { PlannedHours, WeekBars } from './WeekBars'

const day = '2027-01-02'
const weight: DayWeight = { booked: 570, guessed: 3, grade: 'overloaded', reasons: { examToday: true, examTomorrow: false } }
const bars = [
  { day, weight },
  { day: '2027-01-03', weight: { ...weight, booked: 780, grade: 'overloaded' as const } },
]

describe('WeekBars', () => {
  it('exposes the grade, exam and selected date without relying on color', () => {
    const html = renderToStaticMarkup(<WeekBars bars={bars} selected={day} onSelect={() => {}} />)
    expect(html).toContain('aria-label="Saturday, 9.5 hours, overloaded, exam"')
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
  })
})
