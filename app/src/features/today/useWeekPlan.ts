import { addDays } from '../../components/pickerMath'
import { appZone, useAppZone } from '../../lib/appZone'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { draftBlocks, plannedEvents, plannedTasks, planningDays, type DraftTime } from '../../lib/dayPlan'
import { dayWeight } from '../../lib/dayWeight'
import { lighterDay } from '../../lib/lighterDay'
import { queryClient } from '../../lib/queryClient'
import type { CalendarEvent, Task } from '../../lib/types'
import { useAuth } from '../auth/AuthProvider'
import { useCalendarEvents } from '../calendar/api'
import { useFocusStore } from '../focus/focusStore'
import { cachedRitualSeedRows, useRitualSeedRows } from '../rituals/api'
import { liveSeeds, seededTaskIds } from '../rituals/loopDay'
import { useTasks } from '../tasks/api'
import { todayListTasks } from '../tasks/grouping'
import { cachedStarEvents, useStarEvents } from './api'
import { dayBounds } from './dayView'
import { legacyGoalId } from './goalStore'
import { dayTop3 } from './top3Order'

interface DraftPlan {
  picks: readonly string[]
  times?: readonly DraftTime[]
  durations?: ReadonlyMap<string, number>
  goalId?: string
  retainFinished?: boolean
}

const runningTask = (state: ReturnType<typeof useFocusStore.getState>) =>
  state.isRunning && (state.mode === 'pomodoro' || state.mode === 'stopwatch') ? state.activeTask?.id : undefined

export function useWeekPlan(selected: string, now: Date, draft?: DraftPlan, offerMove = false) {
  const zone = useAppZone()
  const today = zoneDateKey(now, zone)
  const userId = useAuth().session?.user.id
  const running = useFocusStore(runningTask)
  const days = planningDays(today, selected)
  // Include the day after the final possible destination so its exam can affect the grade.
  const start = dayBounds(days[0], zone).start
  const end = dayBounds(addDays(selected, 7), zone).end
  const calendar = useCalendarEvents({ start, end })
  const tasksQuery = useTasks()
  const seeds = useRitualSeedRows()
  const tasks = tasksQuery.data ?? []
  const starIds = selected < today ? [] : todayListTasks(tasks, now).filter((t) => t.top3 || t.completed_at).map((t) => t.id)
  const stars = useStarEvents(starIds)
  if (!calendar.isSuccess || !tasksQuery.isSuccess || !seeds.isSuccess || selected < today) return null

  const todayPicks = dayTop3(tasks, legacyGoalId(), stars.data ?? [], now)
  const tasksAtRender = queryClient.getQueryData<Task[]>(['tasks'])
  const rows = queryClient.getQueryData<CalendarEvent[]>(['calendar_events']) ?? []
  const seedPicks = (day: string) => liveSeeds(seededTaskIds(seeds.data, day), tasks)
  const byDay = new Map<string, Task[]>()
  const tasksOn = (day: string) => {
    const cached = byDay.get(day)
    if (cached) return cached
    const activeDraft = day === selected ? draft : undefined
    const picks = activeDraft ? [...activeDraft.picks, ...(activeDraft.retainFinished ? todayPicks.filter((t) => t.status === 'done').map((t) => t.id) : [])]
      : (day === today ? todayPicks : seedPicks(day)).map((t) => t.id)
    const planned = plannedTasks(day, tasks, picks, zone).map((task) => {
      const duration = activeDraft?.durations?.get(task.id)
      return duration === undefined ? task : { ...task, duration_min: duration }
    })
    byDay.set(day, planned)
    return planned
  }
  const events = plannedEvents(calendar.data, tasksAtRender ?? tasks)
  if (draft?.times?.length) events.push(...draftBlocks(selected, tasksOn(selected), draft.times, events, zone))
  const bars = days.map((day) => ({ day, weight: dayWeight(day, events, tasksOn(day), { zone }) }))
  const weight = bars.find((bar) => bar.day === selected)!.weight
  const goal = todayPicks[0]?.id
  const protectedIds = new Set([goal, draft?.goalId, running].filter((id): id is string => !!id))
  if (starIds.length && (!stars.isSuccess || stars.isPlaceholderData)) {
    // Until the star history arrives, any displayed pick could be an older, unranked goal.
    todayPicks.forEach((t) => protectedIds.add(t.id))
  }
  const offer = offerMove && userId
    ? lighterDay({ day: selected, zone, userId, protectedIds, tasks, tasksOn, events, calendar: calendar.data, rows })
    : null

  return {
    bars, weight, offer, userId, zone, events,
    tasks: tasksOn(selected),
    seeds: seedPicks(selected),
    refresh: () => {
      void Promise.all([tasksQuery.refetch(), calendar.refetch(), seeds.refetch(), ...(starIds.length ? [stars.refetch()] : [])])
    },
    stillCurrent: () => {
      const current = new Date()
      return appZone() === zone && zoneDateKey(current, zone) === today && running === runningTask(useFocusStore.getState())
        && queryClient.getQueryState(['calendar_events'])?.status === 'success'
        && queryClient.getQueryState(['tasks'])?.status === 'success'
        && rows === queryClient.getQueryData(['calendar_events'])
        && tasksAtRender === queryClient.getQueryData(['tasks'])
        && seeds.data === cachedRitualSeedRows()
        && goal === dayTop3(tasks, legacyGoalId(), cachedStarEvents(), current)[0]?.id
    },
  }
}

export type WeekPlan = NonNullable<ReturnType<typeof useWeekPlan>>
