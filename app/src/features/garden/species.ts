export interface Species {
  id: string
  name: string
}

// Art-spec order doubles as the unlock order.
export const SPECIES: readonly Species[] = [
  { id: 'mint', name: 'Mint' },
  { id: 'jasmine', name: 'Arabian jasmine' },
  { id: 'olive', name: 'Olive' },
  { id: 'lavender', name: 'Lavender' },
  { id: 'lemon', name: 'Lemon tree' },
  { id: 'fig', name: 'Fig' },
  { id: 'bougainvillea', name: 'Bougainvillea' },
  { id: 'cotton', name: 'Cotton' },
  { id: 'pomegranate', name: 'Pomegranate' },
  { id: 'orange', name: 'Orange tree' },
  { id: 'papyrus', name: 'Papyrus' },
  { id: 'henna', name: 'Henna' },
  { id: 'lotus', name: 'Blue lotus' },
  { id: 'grapevine', name: 'Grapevine' },
  { id: 'prickly_pear', name: 'Prickly pear' },
  { id: 'jacaranda', name: 'Jacaranda' },
  { id: 'guava', name: 'Guava' },
  { id: 'cypress', name: 'Cypress' },
  { id: 'desert_rose', name: 'Desert rose' },
  { id: 'date_palm', name: 'Date palm' },
  { id: 'mango', name: 'Mango' },
  { id: 'carob', name: 'Carob' },
  { id: 'acacia', name: 'Acacia' },
  { id: 'sycamore_fig', name: 'Sycamore fig' },
  { id: 'aleppo_pine', name: 'Aleppo pine' },
  { id: 'doum_palm', name: 'Doum palm' },
  { id: 'royal_poinciana', name: 'Royal poinciana' },
]

export const DEFAULT_SPECIES = 'olive'
export const POINTS_FROM = '2026-09-01'
export const WITHERED_SRC = '/ds/assets/garden/withered.png'
const FREE = 3
const POINTS_PER_UNLOCK = 180

export type Stage = 'seed' | 'sprout' | 'sapling' | 'young' | 'mature' | 'budding' | 'grown'

// These budding pictures are smaller than mature and would make the tree shrink.
export const SKIP_BUDDING: ReadonlySet<string> = new Set([
  'bougainvillea', 'lotus', 'prickly_pear', 'mint', 'papyrus', 'carob', 'lavender', 'grapevine', 'pomegranate', 'fig',
])

export function speciesById(id: string): Species | undefined {
  return SPECIES.find((species) => species.id === id)
}

export function stageFor(fraction: number, speciesId: string): Stage {
  if (fraction >= 1) return 'grown'
  if (fraction >= 0.8 && !SKIP_BUDDING.has(speciesId)) return 'budding'
  if (fraction >= 0.6) return 'mature'
  if (fraction >= 0.4) return 'young'
  if (fraction >= 0.2) return 'sapling'
  if (fraction >= 0.05) return 'sprout'
  return 'seed'
}

export function plantSrc(species: string, stage: Stage): string {
  return stage === 'seed' ? '/ds/assets/garden/seed.png' : `/ds/assets/garden/${species}/${stage}.png`
}

export function growthPoints({ grownMinutes, tasksDone, routineChecks, journalEntries }: {
  grownMinutes: number
  tasksDone: number
  routineChecks: number
  journalEntries: number
}): number {
  return grownMinutes + 10 * (tasksDone + routineChecks + journalEntries)
}

export function unlockedCount(points: number): number {
  return Math.min(SPECIES.length, FREE + Math.floor(Math.max(0, points) / POINTS_PER_UNLOCK))
}

/** Points at which species #index (0-based) opens. */
export function unlockAt(index: number): number {
  return Math.max(0, index - FREE + 1) * POINTS_PER_UNLOCK
}

export function isUnlocked(id: string, points: number): boolean {
  return SPECIES.slice(0, unlockedCount(points)).some((species) => species.id === id)
}

/** "2h 10m" / "45m" */
export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}
