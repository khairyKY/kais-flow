import { expect, it } from 'vitest'
import { addDays, wallToInstant } from '../../../../supabase/functions/_shared/zone.ts'
import { zoneToIso } from '../calendar/eventTime'

// The app and the server must put a wall-clock time at the same instant, DST switches included.
// Santiago and Cairo skip midnight itself in spring.
it('wallToInstant is the app’s zoneToIso', () => {
  const bad: string[] = []
  for (const zone of ['Africa/Cairo', 'America/New_York', 'America/Santiago', 'Pacific/Auckland', 'Europe/London', 'Australia/Lord_Howe'])
    for (let day = '2026-01-01'; day < '2027-01-01'; day = addDays(day, 1))
      for (const [h, m] of [[0, 0], [1, 30], [2, 30], [9, 0], [23, 0], [23, 30]]) {
        const app = zoneToIso(day, `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, zone)
        const server = wallToInstant(day, h, m, zone).toISOString()
        if (app !== server) bad.push(`${zone} ${day} ${h}:${m} ${app} ${server}`)
      }
  expect(bad).toEqual([])
}, 30_000)
