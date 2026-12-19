import type { CalendarEvent, Task } from '../../lib/types'
import { isSynced } from './blockMenuSpec'

/** The title of an ordinary scheduled task follows its task, including old linked rows.
 * Events, external entries and named containers keep their own name. */
export function ownsTaskBlockTitle(event: CalendarEvent, task?: Pick<Task, 'id' | 'title'>): task is Pick<Task, 'id' | 'title'> {
  return !!task && event.type === 'task' && event.task_id === task.id && !isSynced(event)
}

export function taskBlockTitle(event: CalendarEvent, task?: Pick<Task, 'id' | 'title'>): string {
  return ownsTaskBlockTitle(event, task) ? task.title : event.title
}
