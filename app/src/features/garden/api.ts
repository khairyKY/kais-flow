import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { queryClient } from '../../lib/queryClient'
import { writeRow } from '../../lib/outbox'
import { logActivity } from '../../lib/activity'
import { fetchAll } from '../../lib/fetchAll'
import type { GardenPlant, Task } from '../../lib/types'

export function useGardenPlants() {
  return useQuery({
    queryKey: ['garden_plants'],
    queryFn: ({ signal }) => fetchAll<GardenPlant>(
      (from, to) => supabase.from('garden_plants').select('*').order('planted_at').order('id').range(from, to).abortSignal(signal),
      undefined,
      signal,
    ),
  })
}

/** Saves a finished tree in its task's area as it stands now. */
export function plantRow(
  species: string,
  outcome: GardenPlant['outcome'],
  minutes: number,
  plantedAtIso: string,
  forTask: { id: string; area_id?: string | null } | null,
): GardenPlant {
  const now = new Date().toISOString()
  const task = forTask ? queryClient.getQueryData<Task[]>(['tasks'])?.find((t) => t.id === forTask.id) : undefined
  const row: GardenPlant = {
    id: crypto.randomUUID(),
    user_id: '', // DB default auth.uid()
    species,
    outcome,
    minutes: Math.max(0, Math.round(minutes)),
    planted_at: plantedAtIso,
    ended_at: now,
    task_id: forTask?.id ?? null,
    area_id: (task ?? forTask)?.area_id ?? null,
    created_at: now,
    updated_at: now,
  }
  writeRow('garden_plants', row)
  logActivity('focus.planted', 'garden_plant', row.id, { species, outcome, minutes: row.minutes })
  return row
}
