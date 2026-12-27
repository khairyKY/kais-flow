import { describe, expect, it, vi } from 'vitest'
import type { GardenPlant } from '../../lib/types'
import { gardenPoints, seasonTrees } from './useGarden'

vi.mock('../../lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: vi.fn() } } }))

function tree(id: string, planted_at: string, outcome: GardenPlant['outcome'] = 'grown'): GardenPlant {
  return {
    id, planted_at, outcome, minutes: 25, user_id: 'user', species: 'olive',
    ended_at: planted_at, created_at: planted_at, updated_at: planted_at,
    area_id: null, task_id: null,
  }
}

describe('the season list', () => {
  it('uses the local season boundary, includes empty current seasons and falls back to the current plot', () => {
    const autumn = tree('autumn', '2026-11-30T21:59:59Z')
    const winter = tree('winter', '2026-11-30T22:00:00Z', 'wilted')
    const january = tree('january', '2027-01-09T09:00:00Z')
    const trees = [autumn, winter, january]
    const zone = 'Africa/Cairo'
    const past = seasonTrees(trees, '2027-03-01', zone, '2026-winter')
    expect(past.seasons.map((season) => season.key)).toEqual(['2027-spring', '2026-winter', '2026-autumn'])
    expect(past.season.label).toBe('Winter 2026–27')
    expect(past.trees).toEqual([winter, january])

    const fallback = seasonTrees(trees, '2027-03-01', zone, '2026-spring')
    expect(fallback.season.key).toBe('2027-spring')
    expect(fallback.trees).toEqual([])
  })
})

describe('growth points', () => {
  it('counts from midnight in the user’s zone and keeps the weighted breakdown', () => {
    const before = '2026-08-31T20:59:59Z'
    const start = '2026-08-31T21:00:00Z'
    const sources = {
      trees: [tree('old', before), tree('grown', start), tree('wilted', start, 'wilted')],
      tasks: [
        { title: 'Read', completed_at: start },
        { title: 'Review', completed_at: before },
        { title: 'Archived in Trash', completed_at: start, deleted_at: start },
        { title: 'Still to do', completed_at: null },
      ],
      checks: [
        { completed_on: '2026-08-31', routine_id: 'reading' },
        { completed_on: '2026-09-01', routine_id: 'reading' },
        { completed_on: '2026-09-01', routine_id: 'prayer' },
      ],
      entries: [
        { entry_date: '2026-08-31' },
        { entry_date: '2026-09-01' },
        { entry_date: '2026-09-01' },
        { entry_date: '2026-09-01', deleted_at: start },
      ],
      routines: [{ id: 'reading', name: 'Reading' }, { id: 'prayer', name: '🕌 Fajr prayer' }],
    }

    expect(gardenPoints({ ...sources, zone: 'Africa/Cairo' })).toEqual({ total: 65, minutes: 25, tasks: 10, routines: 10, journal: 20 })
    expect(gardenPoints({ ...sources, zone: 'UTC' })).toEqual({ total: 30, minutes: 0, tasks: 0, routines: 10, journal: 20 })
  })
})
