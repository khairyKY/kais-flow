import { describe, expect, it } from 'vitest'
import { calendarDayCount, headerViewLabel, pickHeaderView } from './headerViews'

describe('calendar header views', () => {
  it('labels fitted counts and bounds the remembered preference', () => {
    expect(headerViewLabel(1)).toBe('1 day')
    expect(headerViewLabel(5)).toBe('5 days')
    expect(calendarDayCount(null)).toBe(3)
    expect(calendarDayCount(1)).toBe(2)
    expect(calendarDayCount(8)).toBe(6)
  })

  it('leaves responsive mode before selecting an explicit cell', () => {
    const calls: string[] = []
    pickHeaderView('day', true, 4, 3, () => calls.push('disable'), (cell) => calls.push(cell))
    pickHeaderView('ndays', true, 4, 3, () => calls.push('disable'), (cell) => calls.push(cell))
    pickHeaderView('ndays', false, 2, 3, () => calls.push('disable'), (cell) => calls.push(cell))
    expect(calls).toEqual(['disable', '1', 'disable', '4', '3'])
  })
})
