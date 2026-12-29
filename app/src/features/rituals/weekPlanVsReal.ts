import type { Area, Project, Task } from '../../lib/types'
import { addDaysToKey } from './loopDay'
import { planVsReal } from './planVsReal'

type WeekTask = Parameters<typeof planVsReal>[3][number] & Pick<Task, 'area_id' | 'project_id'>
interface Kind {
  id: string
  name: string
  plannedMin: number
  realMin: number
}

const other = { id: 'other', name: 'Everything else' }

/** Sum the daily reports up to the current loop day, at most one review week. */
export function weekPlanVsReal(
  weekStart: string,
  today: string,
  events: Parameters<typeof planVsReal>[1],
  entries: Parameters<typeof planVsReal>[2],
  tasks: readonly WeekTask[],
  areas: readonly Pick<Area, 'id' | 'name'>[],
  projects: readonly Pick<Project, 'id' | 'name'>[],
) {
  const areaNames = new Map(areas.map((area) => [area.id, area.name]))
  const projectNames = new Map(projects.map((project) => [project.id, project.name]))
  const kindsByTask = new Map(tasks.map((task) => {
    const area = task.area_id ? areaNames.get(task.area_id) : undefined
    const project = task.project_id ? projectNames.get(task.project_id) : undefined
    const kind = area ? { id: `area:${task.area_id}`, name: area }
      : project ? { id: `project:${task.project_id}`, name: project } : other
    return [task.id, kind]
  }))
  const kinds = new Map<string, Kind>()
  function count(kind: Pick<Kind, 'id' | 'name'>, planned: number, real: number) {
    const total = kinds.get(kind.id) ?? { ...kind, plannedMin: 0, realMin: 0 }
    total.plannedMin += planned
    total.realMin += real
    kinds.set(kind.id, total)
  }

  let plannedMin = 0
  let realMin = 0
  for (let i = 0, day = weekStart; i < 7 && day <= today; i++, day = addDaysToKey(weekStart, i)) {
    const report = planVsReal(day, events, entries, tasks)
    plannedMin += report.plannedMin
    realMin += report.realMin
    let taskFocus = 0
    for (const row of report.rows) {
      count(kindsByTask.get(row.taskId) ?? other, row.plannedMin, row.realMin)
      taskFocus += row.realMin
    }
    if (report.realMin > taskFocus) count(other, 0, report.realMin - taskFocus)
  }
  let runsLong: Kind | null = null
  let overBy = 15
  const ranked = [...kinds.values()].sort((a, b) => b.plannedMin - a.plannedMin)
  for (const kind of ranked) {
    if (kind.id === other.id || kind.plannedMin === 0) continue
    const extra = kind.realMin - kind.plannedMin
    if (extra < overBy || (extra === overBy && runsLong)) continue
    runsLong = kind
    overBy = extra
  }
  return { plannedMin, realMin, runsLong, kinds: ranked.filter((kind) => kind !== runsLong).slice(0, 5) }
}
