import { describe, expect, it } from 'vitest'
import { zoneDateKey } from './dateShortcuts'
import { seasonOf, seasonRange } from './seasons'
import type { Season } from './seasons'

describe('seasonOf', () => {
  it.each([
    ['2026-03-01', 'spring', 'Spring 2026'],
    ['2026-05-31', 'spring', 'Spring 2026'],
    ['2026-06-01', 'summer', 'Summer 2026'],
    ['2026-08-31', 'summer', 'Summer 2026'],
    ['2026-09-01', 'autumn', 'Autumn 2026'],
    ['2026-11-30', 'autumn', 'Autumn 2026'],
    ['2026-12-01', 'winter', 'Winter 2026–27'],
    ['2027-01-08', 'winter', 'Winter 2026–27'],
    ['2027-02-28', 'winter', 'Winter 2026–27'],
  ])('assigns %s to %s', (dateKey, season, label) => {
    expect(seasonOf(dateKey)).toEqual({ season, year: 2026, key: `2026-${season}`, label })
  })

  it('keeps leap day in the previous December’s winter', () => {
    expect(seasonOf('2028-02-29')).toEqual({ season: 'winter', year: 2027, key: '2027-winter', label: 'Winter 2027–28' })
    expect(seasonOf('2028-03-01')).toMatchObject({ season: 'spring', year: 2028 })
  })
})

describe('seasonRange', () => {
  const boundaries: [season: Season, zone: string, start: string, end: string][] = [
    ['spring', 'Africa/Cairo', '2026-02-28T22:00:00.000Z', '2026-05-31T21:00:00.000Z'],
    ['summer', 'Africa/Cairo', '2026-05-31T21:00:00.000Z', '2026-08-31T21:00:00.000Z'],
    ['autumn', 'Africa/Cairo', '2026-08-31T21:00:00.000Z', '2026-11-30T22:00:00.000Z'],
    ['winter', 'Africa/Cairo', '2026-11-30T22:00:00.000Z', '2027-02-28T22:00:00.000Z'],
    ['spring', 'America/Los_Angeles', '2026-03-01T08:00:00.000Z', '2026-06-01T07:00:00.000Z'],
    ['summer', 'America/Los_Angeles', '2026-06-01T07:00:00.000Z', '2026-09-01T07:00:00.000Z'],
    ['autumn', 'America/Los_Angeles', '2026-09-01T07:00:00.000Z', '2026-12-01T08:00:00.000Z'],
    ['winter', 'America/Los_Angeles', '2026-12-01T08:00:00.000Z', '2027-03-01T08:00:00.000Z'],
  ]

  it.each(boundaries)('uses the local midnight boundaries of %s in %s', (season, zone, start, end) => {
    expect(seasonRange(season, 2026, zone)).toEqual([start, end])
    const keyAt = (ms: number) => seasonOf(zoneDateKey(new Date(ms), zone)).key
    expect(keyAt(Date.parse(start) - 1)).not.toBe(`2026-${season}`)
    expect(keyAt(Date.parse(start))).toBe(`2026-${season}`)
    expect(keyAt(Date.parse(end) - 1)).toBe(`2026-${season}`)
    expect(keyAt(Date.parse(end))).not.toBe(`2026-${season}`)
  })
})
