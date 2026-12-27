import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { splitEmojiSegments } from '../../components/emojiSegments'
import { useAppZone } from '../../lib/appZone'
import { zoneDateKey, zoneWallTimeToIso } from '../../lib/dateShortcuts'
import { seasonOf } from '../../lib/seasons'
import type { Area, GardenPlant, JournalEntry, Routine, RoutineCompletion, Task } from '../../lib/types'
import { useAreas } from '../areas/api'
import { useDayRollover } from '../calendar/useDayRollover'
import { useJournalEntries } from '../journal/api'
import { useRoutineCompletions, useRoutines } from '../routines/api'
import { useTasks } from '../tasks/api'
import { useGardenPlants } from './api'
import { growthPoints, isUnlocked, POINTS_FROM, unlockedCount } from './species'

const EMPTY_TREES: GardenPlant[] = []
const EMPTY_AREAS: Area[] = []
const ARRIVAL_MS = 2500

export function seasonTrees(trees: readonly GardenPlant[], today: string, zone: string, seasonKey?: string) {
  const current = seasonOf(today)
  const groups = new Map<string, { season: ReturnType<typeof seasonOf>; trees: GardenPlant[] }>([
    [current.key, { season: current, trees: [] }],
  ])
  for (const tree of trees) {
    const season = seasonOf(zoneDateKey(new Date(tree.planted_at), zone))
    let group = groups.get(season.key)
    if (!group) {
      group = { season, trees: [] }
      groups.set(season.key, group)
    }
    group.trees.push(tree)
  }
  const seasons = Array.from(groups.values(), ({ season }) => season).sort((a, b) =>
    b.year - a.year || SEASON_ORDER.indexOf(b.season) - SEASON_ORDER.indexOf(a.season),
  )
  const selected = groups.get(seasonKey ?? current.key) ?? groups.get(current.key)!
  return { ...selected, seasons }
}

const SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter']

function prayer(name: string): boolean {
  const title = splitEmojiSegments(name).map((segment) => segment.type === 'text' ? segment.value : '').join('').trim()
  return /^(?:(?:pray\s+)?(?:fajr|dhuhr|zuhr|asr|maghrib|isha)(?:\s+prayer)?|prayer|salah|salat|(?:صلاة\s+)?(?:الفجر|الظهر|العصر|المغرب|العشاء))$/iu.test(title)
}

export function gardenPoints({
  trees, tasks, checks, entries, routines, zone,
}: {
  trees: readonly Pick<GardenPlant, 'outcome' | 'minutes' | 'planted_at'>[]
  tasks: readonly Pick<Task, 'title' | 'completed_at' | 'deleted_at'>[]
  checks: readonly Pick<RoutineCompletion, 'completed_on' | 'routine_id'>[]
  entries: readonly Pick<JournalEntry, 'entry_date' | 'deleted_at'>[]
  routines: readonly Pick<Routine, 'id' | 'name'>[]
  zone: string
}) {
  const [year, month, day] = POINTS_FROM.split('-').map(Number)
  const since = Date.parse(zoneWallTimeToIso(zone, year, month, day))
  const prayerRoutines = new Set(routines.filter((routine) => prayer(routine.name)).map((routine) => routine.id))
  const grownMinutes = trees.reduce((sum, tree) =>
    tree.outcome === 'grown' && Date.parse(tree.planted_at) >= since ? sum + tree.minutes : sum, 0)
  const tasksDone = tasks.filter((task) =>
    !task.deleted_at && task.completed_at && Date.parse(task.completed_at) >= since && !prayer(task.title)).length
  const routineChecks = checks.filter((check) => check.completed_on >= POINTS_FROM && !prayerRoutines.has(check.routine_id)).length
  const journalEntries = entries.filter((entry) => !entry.deleted_at && entry.entry_date >= POINTS_FROM).length
  return {
    total: growthPoints({ grownMinutes, tasksDone, routineChecks, journalEntries }),
    minutes: grownMinutes,
    tasks: growthPoints({ grownMinutes: 0, tasksDone, routineChecks: 0, journalEntries: 0 }),
    routines: growthPoints({ grownMinutes: 0, tasksDone: 0, routineChecks, journalEntries: 0 }),
    journal: growthPoints({ grownMinutes: 0, tasksDone: 0, routineChecks: 0, journalEntries }),
  }
}

type GardenQuery = { data: unknown; error: Error | null; isPending: boolean; refetch: () => Promise<unknown> }

function queryState(queries: GardenQuery[]) {
  return {
    pending: queries.some((query) => query.isPending),
    error: queries.find((query) => query.error && query.data === undefined)?.error ?? null,
    retry: () => {
      for (const query of queries) if (query.error) void query.refetch()
    },
  }
}

export function useGardenSeason(seasonKey?: string) {
  const zone = useAppZone()
  useDayRollover()
  const today = zoneDateKey(new Date(), zone)
  const plants = useGardenPlants()
  const areasQuery = useAreas()
  // Observe the same query without its active-only selector to keep occupied beds of trashed areas.
  const rawAreas = useQuery<Area[]>({ queryKey: ['areas'], enabled: false })
  const allTrees = plants.data ?? EMPTY_TREES
  const selection = useMemo(() => seasonTrees(allTrees, today, zone, seasonKey), [allTrees, today, zone, seasonKey])
  return { ...selection, areas: rawAreas.data ?? EMPTY_AREAS, allTrees, zone, ...queryState([plants, areasQuery]) }
}

export function useGarden(seasonKey?: string) {
  const { allTrees, zone, pending, error, retry, ...garden } = useGardenSeason(seasonKey)
  const tasks = useTasks()
  const checks = useRoutineCompletions()
  const entries = useJournalEntries()
  const routines = useRoutines()
  const points = useMemo(() => gardenPoints({
    trees: allTrees, tasks: tasks.data ?? [], checks: checks.data ?? [],
    entries: entries.data ?? [], routines: routines.data ?? [], zone,
  }), [allTrees, tasks.data, checks.data, entries.data, routines.data, zone])
  const totals = useMemo(() => {
    let totalMinutes = 0
    let withered = 0
    for (const tree of garden.trees) {
      if (tree.outcome === 'wilted') withered++
      else totalMinutes += tree.minutes
    }
    return { totalMinutes, withered }
  }, [garden.trees])
  const sources = queryState([tasks, checks, entries, routines])
  return {
    ...garden,
    ...totals,
    points,
    isUnlocked: (id: string) => isUnlocked(id, points.total),
    unlocked: unlockedCount(points.total),
    pending: pending || sources.pending,
    error: error ?? sources.error,
    retry: () => {
      retry()
      sources.retry()
    },
  }
}

/** Only animate a newly synced result while this season is already on screen. */
export function useGardenArrival(trees: readonly GardenPlant[], seasonKey: string, enabled: boolean) {
  const [last, setLast] = useState({ trees, seasonKey, enabled, arrivalId: null as string | null })
  if (last.seasonKey !== seasonKey || last.enabled !== enabled) {
    setLast({ trees, seasonKey, enabled, arrivalId: null })
  } else if (last.trees !== trees) {
    const previous = new Set(last.trees.map((tree) => tree.id))
    const now = Date.now()
    const fresh = enabled && trees.findLast((tree) => !previous.has(tree.id) && Math.abs(now - Date.parse(tree.ended_at)) < ARRIVAL_MS)
    setLast({ trees, seasonKey, enabled, arrivalId: fresh ? fresh.id : last.arrivalId })
  }
  useEffect(() => {
    if (!last.arrivalId) return
    const timer = window.setTimeout(() => setLast((state) => ({ ...state, arrivalId: null })), ARRIVAL_MS)
    return () => window.clearTimeout(timer)
  }, [last.arrivalId])
  return last.arrivalId
}
