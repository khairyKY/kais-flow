import { addDays } from '../../components/pickerMath'
import { appZone, useAppZone } from '../../lib/appZone'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { draftBlocks, plannedEvents, plannedTasks, planningDays, type DraftTime } from '../../lib/dayPlan'
import { dayWeight } from '../../lib/dayWeight'
import { lighterDay } from '../../lib/lighterDay'
import { queryClient } from '../../lib/queryClient'
import type { CalendarEvent, Project, Task } from '../../lib/types'
import { useAuth } from '../auth/AuthProvider'
import { expanded, useCalendarEvents } from '../calendar/api'
import { useFocusStore } from '../focus/focusStore'
import { useProjects } from '../projects/api'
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
  carryOverFrom?: string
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
  const projects = useProjects()
  const seeds = useRitualSeedRows()
  const tasks = tasksQuery.data ?? []
  const starIds = selected < today ? [] : todayListTasks(tasks, now).filter((t) => t.top3 || t.completed_at).map((t) => t.id)
  const stars = useStarEvents(starIds)
  if (calendar.data === undefined || tasksQuery.data === undefined || selected < today) return null

  const todayPicks = dayTop3(tasks, legacyGoalId(), stars.data ?? [], now)
  const tasksAtRender = queryClient.getQueryData<Task[]>(['tasks'])
  const rows = queryClient.getQueryData<CalendarEvent[]>(['calendar_events']) ?? []
  const calendarAtRender = expanded(rows, start.getTime(), end.getTime(), zone, true)
  const projectsAtRender = queryClient.getQueryData<Project[]>(['projects'])
  const seedPicks = (day: string) => liveSeeds(seededTaskIds(seeds.data ?? [], day), tasks)
  const selectedSeeds = seedPicks(selected)
  const selectedPicks = draft?.picks ?? (selected === today ? todayPicks : selectedSeeds).map((task) => task.id)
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
  const events = plannedEvents(calendarAtRender, tasksAtRender ?? tasks)
  if (draft?.times?.length) events.push(...draftBlocks(selected, tasksOn(selected), draft.times, events, zone))
  const bars = days.map((day) => ({ day, weight: dayWeight(day, events, tasksOn(day), { zone }) }))
  const weight = bars.find((bar) => bar.day === selected)!.weight
  const goal = todayPicks[0]?.id
  const protectedIds = new Set((draft?.carryOverFrom ? [draft.goalId, running] : [goal, selectedSeeds[0]?.id, draft?.goalId, running])
    .filter((id): id is string => !!id))
  if (!draft?.carryOverFrom && starIds.length && (stars.data === undefined || stars.isPlaceholderData)) {
    // Until the star history arrives, any displayed pick could be an older, unranked goal.
    todayPicks.forEach((t) => protectedIds.add(t.id))
  }
  if (!projectsAtRender) tasks.forEach((task) => { if (task.project_id) protectedIds.add(task.id) })
  const sharedProjects = new Set(projectsAtRender?.filter((project) => project.shared_circle_id).map((project) => project.id))
  const offer = offerMove && userId && seeds.data !== undefined
    ? lighterDay({ day: selected, zone, userId, protectedIds, tasks, tasksOn, events, calendar: calendarAtRender, rows, sharedProjects,
      picks: new Set(selectedPicks), carryOverFrom: draft?.carryOverFrom })
    : null

  return {
    bars, weight, offer, userId, zone, events,
    tasks: tasksOn(selected),
    seeds: selectedSeeds,
    isDraft: !!draft,
    refresh: () => {
      void Promise.all([tasksQuery.refetch(), calendar.refetch(), seeds.refetch(), projects.refetch(), ...(starIds.length ? [stars.refetch()] : [])])
    },
    stillCurrent: () => {
      const current = new Date()
      return appZone() === zone && zoneDateKey(current, zone) === today && running === runningTask(useFocusStore.getState())
        && rows === queryClient.getQueryData(['calendar_events'])
        && calendarAtRender === expanded(rows, start.getTime(), end.getTime(), zone, true)
        && tasksAtRender === queryClient.getQueryData(['tasks'])
        && projectsAtRender === queryClient.getQueryData(['projects'])
        && seeds.data === cachedRitualSeedRows()
        && (!!draft?.carryOverFrom || goal === dayTop3(tasks, legacyGoalId(), cachedStarEvents(), current)[0]?.id)
    },
  }
}

export type WeekPlan = NonNullable<ReturnType<typeof useWeekPlan>>
