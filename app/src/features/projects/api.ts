import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { writeRow } from '../../lib/outbox'
import { logActivity } from '../../lib/activity'
import { toastUndo } from '../../lib/undo'
import { useToastStore } from '../../lib/toastStore'
import { queryClient } from '../../lib/queryClient'
import { carryTasksToDomain } from '../tasks/api'
import { duplicateProjectRows } from '../tasks/duplicate'
import type { Project, Task, TimeEntry } from '../../lib/types'

export function useProjects() {
  return useQuery({
    queryKey: ['projects'],
    queryFn: async () => {
      const { data, error } = await supabase.from('projects').select('*').order('name')
      if (error) throw error
      return data as Project[]
    },
    // Trashed projects (0044) stay in the cache for Undo; no list shows them (Trash reads its own).
    select: (projects) => projects.filter((p) => !p.deleted_at),
  })
}

export function useTimeEntries() {
  return useQuery({
    queryKey: ['time_entries'],
    queryFn: async () => {
      const { data, error } = await supabase.from('time_entries').select('*').order('started_at', { ascending: false })
      if (error) throw error
      return data as TimeEntry[]
    },
  })
}

function nowIso() {
  return new Date().toISOString()
}

/** punch 42: "this month" figures must actually mean this month — read against the local
 *  calendar month at call time, so the number rolls over when the month does. */
export function isThisMonth(iso: string | null | undefined): boolean {
  if (!iso) return false
  const d = new Date(iso)
  const now = new Date()
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
}

export function createProject(
  name: string,
  domainId: string | null,
  type: Project['type'] = 'standard',
  engagementModel?: string | null,
  targetDate?: string | null,
  color?: string | null,
  milestones: Project['milestones'] = [],
  checklist: Project['checklist'] = []
): Project {
  const project: Project = {
    id: crypto.randomUUID(),
    domain_id: domainId,
    name,
    type,
    status: 'active',
    color: color ?? null,
    target_date: targetDate ?? null,
    milestones,
    checklist,
    engagement_model: engagementModel ?? null,
    created_at: nowIso(),
    updated_at: nowIso(),
  }
  writeRow('projects', project)
  logActivity('project.created', 'project', project.id, { name, domain_id: domainId, type })
  return project
}

export function renameProject(project: Project, name: string): void {
  const updated = { ...project, name, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.renamed', 'project', project.id, { name })
}

/** A project's domain (its page's Domain field, the Projects row menu). Kai 2026-10-07: its tasks
 * now go with it — they kept the old domain_id, so they still read as the old domain — and one
 * Undo takes it all back. */
export function reparentProject(project: Project, domainId: string | null, domainName = ''): void {
  if (project.domain_id === domainId) return
  writeRow('projects', { ...project, domain_id: domainId, updated_at: nowIso() })
  const undoTasks = carryTasksToDomain('project_id', project.id, domainId)
  logActivity('project.reparented', 'project', project.id, { domain_id: domainId })
  toastUndo(domainId ? `Moved to ${domainName || 'another domain'}` : 'Out of its domain', () => {
    const current = queryClient.getQueryData<Project[]>(['projects'])?.find((p) => p.id === project.id) ?? project
    writeRow('projects', { ...current, domain_id: project.domain_id, updated_at: nowIso() })
    undoTasks()
    logActivity('project.reparented', 'project', project.id, { domain_id: project.domain_id })
  })
}

export function archiveProject(project: Project): void {
  const updated = { ...project, status: 'archived', updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.archived', 'project', project.id, {})
}

export function restoreProject(project: Project): void {
  const updated = { ...project, status: 'active', updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.restored', 'project', project.id, {})
}

/** Finish / Archive = one tap + Undo (product audit 2026-10-12, Flow Audit §4). The pressing
 * ceremony is offered afterwards — `press` rides the same toast as "Press it ✿" (and the Herbarium
 * shelf offers it too) — never a step in the way of filing the project. */
export function finishProjectWithUndo(project: Project, press?: () => void): void {
  archiveProject(project)
  toastUndo(`Finished · ${project.name}`, () => restoreProject(project))
  if (!press) return
  // ToastHost draws an action beside Undo; toastUndo itself takes none, so it's set on that toast.
  const t = useToastStore.getState().toasts.at(-1)
  if (t) useToastStore.setState((s) => ({ toasts: s.toasts.map((x) => (x.id === t.id ? { ...x, action: { label: 'Press it ✿', run: press } } : x)) }))
}

/** The Finished list's restore (desktop and phone): back to active, "Restored · Undo" files it away again. */
export function restoreProjectWithUndo(project: Project): void {
  restoreProject(project)
  toastUndo('Restored', () => archiveProject(project))
}

/** Kai 2026-10-03 (Projects ⋯ / right-click → Delete): to Trash, no confirm, "Moved to Trash ·
 * Undo". Its tasks keep their project_id while it rests there, so Undo or Trash → Restore puts
 * everything back; only composting it (30 days) lets them go, to no project (migration 0044). */
export function deleteProjectWithUndo(project: Project): void {
  writeRow('projects', { ...project, deleted_at: nowIso(), updated_at: nowIso() })
  logActivity('project.deleted', 'project', project.id, { name: project.name })
  toastUndo('Moved to Trash', () => restoreTrashedProject(project))
}

/** Duplicate project (Kai 2026-10-17; the Projects row menu, the project page's footer): "<name> (copy)"
 * with its milestones and checklist afresh and its tasks as open, undated, unscheduled copies
 * (tasks/duplicate duplicateProjectRows). One Undo removes the copy and its tasks outright. */
export function duplicateProjectWithUndo(project: Project): Project {
  const { project: copy, tasks } = duplicateProjectRows(project, queryClient.getQueryData<Task[]>(['tasks']) ?? [], new Date())
  writeRow('projects', copy)
  logActivity('project.created', 'project', copy.id, { name: copy.name, domain_id: copy.domain_id, type: copy.type, duplicate_of: project.id })
  for (const { copy: t, of } of tasks) {
    writeRow('tasks', t)
    logActivity('task.created', 'task', t.id, { duplicate_of: of })
  }
  const n = tasks.filter((r) => r.copy.project_id === copy.id).length
  toastUndo(`Duplicated · ${copy.name}${n ? ` · ${n} task${n === 1 ? '' : 's'}` : ''}`, () => {
    for (const { copy: t } of [...tasks].reverse()) writeRow('tasks', { id: t.id }, 'delete')
    writeRow('projects', { id: copy.id }, 'delete')
  })
  return copy
}

export function restoreTrashedProject(project: Project): void {
  writeRow('projects', { ...project, deleted_at: null, updated_at: nowIso() })
  logActivity('project.restored', 'project', project.id, { from: 'trash' })
}

export function updateProjectColor(project: Project, color: string | null): void {
  const updated = { ...project, color, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.color_changed', 'project', project.id, { color })
}

export function updateProjectEngagement(project: Project, engagementModel: string | null): void {
  const updated = { ...project, engagement_model: engagementModel, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.engagement_changed', 'project', project.id, { engagement_model: engagementModel })
}

export function updateProjectTargetDate(project: Project, targetDate: string | null): void {
  const updated = { ...project, target_date: targetDate, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.target_date_changed', 'project', project.id, { target_date: targetDate })
}

export function addProjectMilestone(project: Project, title: string, weight: number): void {
  const milestones = project.milestones ? [...project.milestones] : []
  const newMilestone = {
    id: crypto.randomUUID(),
    title,
    weight,
    completed: false,
  }
  milestones.push(newMilestone)
  const updated = { ...project, milestones, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.milestone_added', 'project', project.id, { title, weight })
}

export function toggleProjectMilestone(project: Project, milestoneId: string): void {
  if (!project.milestones) return
  const milestones = project.milestones.map((m) =>
    m.id === milestoneId ? { ...m, completed: !m.completed } : m
  )
  const toggled = milestones.find((m) => m.id === milestoneId)
  const updated = { ...project, milestones, updated_at: nowIso() }
  writeRow('projects', updated)
  if (toggled) {
    logActivity(
      toggled.completed ? 'project.milestone_completed' : 'project.milestone_uncompleted',
      'project',
      project.id,
      { milestone_id: milestoneId, title: toggled.title }
    )
  }
}

/** The one milestone-array writer — rename, remove and their undos all route through it,
 *  so an undo replays the exact prior array through the same outbox path as the original write. */
export function setProjectMilestones(project: Project, milestones: NonNullable<Project['milestones']>): void {
  writeRow('projects', { ...project, milestones, updated_at: nowIso() })
}

export function renameProjectMilestone(project: Project, milestoneId: string, title: string): void {
  if (!project.milestones) return
  setProjectMilestones(
    project,
    project.milestones.map((m) => (m.id === milestoneId ? { ...m, title } : m))
  )
  logActivity('project.milestone_renamed', 'project', project.id, { milestone_id: milestoneId, title })
}

export function reweighProjectMilestone(project: Project, milestoneId: string, weight: number): void {
  if (!project.milestones) return
  setProjectMilestones(
    project,
    project.milestones.map((m) => (m.id === milestoneId ? { ...m, weight } : m))
  )
  logActivity('project.milestone_reweighted', 'project', project.id, { milestone_id: milestoneId, weight })
}

export function removeProjectMilestone(project: Project, milestoneId: string): void {
  if (!project.milestones) return
  setProjectMilestones(
    project,
    project.milestones.filter((m) => m.id !== milestoneId)
  )
  logActivity('project.milestone_removed', 'project', project.id, { milestone_id: milestoneId })
}

export function addProjectChecklistItem(
  project: Project,
  title: string,
  type: 'one-shot' | 'task-linked',
  taskId: string | null = null
): void {
  const checklist = project.checklist ? [...project.checklist] : []
  const newItem = {
    id: crypto.randomUUID(),
    title,
    type,
    completed: false,
    task_id: taskId,
  }
  checklist.push(newItem)
  const updated = { ...project, checklist, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.checklist_item_added', 'project', project.id, { title, type })
}

export function toggleProjectChecklistItem(project: Project, itemId: string): void {
  if (!project.checklist) return
  const checklist = project.checklist.map((item) =>
    item.id === itemId ? { ...item, completed: !item.completed } : item
  )
  const toggled = checklist.find((item) => item.id === itemId)
  const updated = { ...project, checklist, updated_at: nowIso() }
  writeRow('projects', updated)
  if (toggled) {
    logActivity(
      toggled.completed ? 'project.checklist_item_completed' : 'project.checklist_item_uncompleted',
      'project',
      project.id,
      { item_id: itemId, title: toggled.title }
    )
  }
}

/** Renames the checklist line only — a task-linked item's task keeps its own title. */
export function renameProjectChecklistItem(project: Project, itemId: string, title: string): void {
  if (!project.checklist) return
  const checklist = project.checklist.map((item) => (item.id === itemId ? { ...item, title } : item))
  writeRow('projects', { ...project, checklist, updated_at: nowIso() })
  logActivity('project.checklist_item_renamed', 'project', project.id, { item_id: itemId, title })
}

/** The checklist's Undo writer, like setProjectMilestones: the exact prior array, same outbox path. */
export function setProjectChecklist(project: Project, checklist: NonNullable<Project['checklist']>): void {
  writeRow('projects', { ...project, checklist, updated_at: nowIso() })
}

export function removeProjectChecklistItem(project: Project, itemId: string): void {
  if (!project.checklist) return
  const checklist = project.checklist.filter((item) => item.id !== itemId)
  const updated = { ...project, checklist, updated_at: nowIso() }
  writeRow('projects', updated)
  logActivity('project.checklist_item_removed', 'project', project.id, { item_id: itemId })
}

export function logTimeEntry(
  projectId: string | null,
  taskId: string | null,
  note: string,
  durationMin: number,
  startedAt: string
): TimeEntry {
  const entry: TimeEntry = {
    id: crypto.randomUUID(),
    user_id: '', // Will be overridden by default auth.uid() in DB/outbox
    project_id: projectId,
    task_id: taskId,
    note,
    duration_min: durationMin,
    started_at: startedAt,
    ended_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  }
  writeRow('time_entries', entry)
  logActivity('project.work_logged', 'project', projectId || taskId || crypto.randomUUID(), {
    time_entry_id: entry.id,
    note,
    duration_min: durationMin,
  })
  return entry
}
