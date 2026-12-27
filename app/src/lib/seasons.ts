// Seasons.dc.html: the season is real, read from the clock (the Android Season widget shows it).
// Kai 2026-10-12 ("fix or cut"): the weather was cut — it was Cairo's for everyone (a time zone has
// no coordinates), and he doesn't live in Cairo. Bring it back only with a real place setting.
import { zoneWallTimeToIso } from './dateShortcuts'

export type Season = 'spring' | 'summer' | 'autumn' | 'winter'

// Same meteorological-season convention as features/herbarium/HerbariumPage.tsx's getSeasonAndYear.
export function getSeason(date: Date): Season {
  const month = date.getMonth()
  if (month >= 2 && month <= 4) return 'spring'
  if (month >= 5 && month <= 7) return 'summer'
  if (month >= 8 && month <= 10) return 'autumn'
  return 'winter'
}

const START_MONTH: Record<Season, number> = { spring: 3, summer: 6, autumn: 9, winter: 12 }

/** The date key is already in the user's zone. Winter belongs to its December year. */
export function seasonOf(dateKey: string) {
  const [calendarYear, month] = dateKey.split('-').map(Number)
  const season: Season = month < 3 || month === 12 ? 'winter'
    : month < 6 ? 'spring' : month < 9 ? 'summer' : 'autumn'
  const year = month < 3 ? calendarYear - 1 : calendarYear
  const name = season[0].toUpperCase() + season.slice(1)
  const label = season === 'winter' ? `${name} ${year}–${String(year + 1).slice(-2)}` : `${name} ${year}`
  return { season, year, key: `${year}-${season}`, label }
}

/** Inclusive start and exclusive end at local midnight, expressed as UTC instants. */
export function seasonRange(season: Season, year: number, zone: string): [startIso: string, endIso: string] {
  const startMonth = START_MONTH[season]
  return [
    zoneWallTimeToIso(zone, year, startMonth, 1),
    season === 'winter'
      ? zoneWallTimeToIso(zone, year + 1, START_MONTH.spring, 1)
      : zoneWallTimeToIso(zone, year, startMonth + 3, 1),
  ]
}
