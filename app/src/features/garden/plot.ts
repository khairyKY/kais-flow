import type { Area } from '../../lib/types'

export type PlotTree = {
  id: string
  species: string
  outcome: 'grown' | 'wilted'
  minutes: number
  planted_at: string
  area_id: string | null
}

export type PlotArea = Pick<Area, 'id' | 'name' | 'deleted_at'> & { sort_order?: Area['sort_order'] | null }

export type Bed = {
  key: string
  name: string
  bi: number
  bj: number
  i0: number
  j0: number
  used: boolean
}

type TilePosition = { i: number; j: number }
type SpritePosition = TilePosition & { du: number; dv: number }
type BedPosition = { a: number; b: number; bedKey: string }
export type GrowingTile = SpritePosition & { bedKey: string }
export type PlacedTree<T extends PlotTree = PlotTree> = T & SpritePosition & BedPosition & {
  size: number
  mirror: boolean
}

export type Tile = TilePosition & { mirror: boolean; edgeLeft: boolean; edgeRight: boolean }
type UV = [u: number, v: number]
export type Lane = TilePosition & { axis: 'i' | 'j'; polygon: UV[] }
export type Stake = GrowingTile & { name: string; size: number; mirror: boolean; tilt: number }

export type Plan<T extends PlotTree = PlotTree> = {
  B: number
  G: number
  N: number
  beds: Bed[]
  trees: PlacedTree<T>[]
  tiles: Tile[]
  lanes: Lane[]
  stakes: Stake[]
  growingTile: GrowingTile | null
}

const COMMONS = 'commons'
const HEADROOM = 1.4
export const ANCHOR = { x: 0.5, y: 0.883 } as const

export function treeSize(minutes: number): number {
  return Math.max(0.80, Math.min(1.02, 0.86 + (minutes - 25) * 0.0048))
}

export function tileBox(i: number, j: number, N: number, W: number) {
  return { x0: (i - j + N - 1) * W / 2, y0: (i + j) * W / 4 + HEADROOM * W }
}

export function uvToPx(u: number, v: number, W: number) {
  return { x: (1 + u - v) * W / 2, y: (1 + u + v) * W / 4 }
}

export function spritePoint(i: number, j: number, du: number, dv: number, N: number, W: number) {
  const { x0, y0 } = tileBox(i, j, N, W)
  const { x, y } = uvToPx(du, dv, W)
  return { x: x0 + x, y: y0 + y }
}

export function plotSize(N: number, W: number) {
  return { width: N * W, height: HEADROOM * W + N * W / 2 + 0.4 * W }
}

/** Sort sprites by this value, then by i when depths tie. */
export function depth({ i, j, du, dv }: SpritePosition): number {
  return (i + du) + (j + dv)
}

function rng(key: string): () => number {
  // FNV-1a seed, then the mock-up's mulberry32.
  let seed = 2166136261
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619)
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function jitter(random: () => number, magnitude: number): number {
  return (random() - 0.5) * 2 * magnitude
}

function ringOrder(centre: number): [bi: number, bj: number][] {
  const positions: [number, number][] = []
  for (let radius = 1; radius <= centre; radius++) {
    const lo = centre - radius
    const hi = centre + radius
    positions.push(
      [lo, centre], [centre, hi], [hi, centre], [centre, lo],
      [hi, hi], [lo, lo], [lo, hi], [hi, lo],
    )
    // On larger rings, fill the remaining sides in order of distance from their midpoints.
    for (let offset = 1; offset < radius; offset++) {
      const before = centre - offset
      const after = centre + offset
      positions.push(
        [lo, before], [before, hi], [hi, after], [after, lo],
        [lo, after], [after, hi], [hi, before], [before, lo],
      )
    }
  }
  return positions
}

function fillOrder(B: number) {
  const tiles = []
  for (let a = 0; a < B; a++) {
    for (let b = 0; b < B; b++) {
      tiles.push({ a, b, key: `${a}|${b}`, order: (a + b) * 10 + Math.abs(a - b) })
    }
  }
  return tiles.sort((a, b) => a.order - b.order)
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function planLanes(B: number, N: number, seasonKey: string): Lane[] {
  const lanes: Lane[] = []
  for (let k = B; k < N; k += B + 1) {
    for (const axis of ['i', 'j'] as const) {
      const random = rng(`${seasonKey}|${axis}${k}`)
      const boundaries = Array.from({ length: N + 1 }, () => [jitter(random, 0.15), 0.12 + random() * 0.14])
      for (let t = 0; t < N; t++) {
        const [c0, w0] = boundaries[t]
        const [c1, w1] = boundaries[t + 1]
        const polygon: UV[] = [[c0 - w0, -0.5], [c0 + w0, -0.5], [c1 + w1, 0.5], [c1 - w1, 0.5]]
        lanes.push(axis === 'i'
          ? { i: k, j: t, axis, polygon }
          : { i: t, j: k, axis, polygon: polygon.map(([u, v]) => [v, u]) })
      }
    }
  }
  return lanes
}

export function planPlot<T extends PlotTree>({ trees, areas, seasonKey, growing }: {
  trees: readonly T[]
  areas: readonly PlotArea[]
  seasonKey: string
  growing?: { areaId: string | null } | null
}): Plan<T> {
  const plantedAreas = new Set(trees.map((tree) => tree.area_id))
  if (growing) plantedAreas.add(growing.areaId)
  const eligibleAreas = areas.filter((area) => !area.deleted_at || plantedAreas.has(area.id)).sort((a, b) =>
    (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity)
    || a.name.localeCompare(b.name, 'en') || compareIds(a.id, b.id))

  let G = 3
  while (eligibleAreas.length > G * G - 1) G += 2
  const centre = (G - 1) / 2
  const positions = ringOrder(centre)
  const assignments = [
    { key: COMMONS, name: 'Commons', bi: centre, bj: centre },
    ...eligibleAreas.map(({ id, name }, index) => {
      const [bi, bj] = positions[index]
      return { key: id, name, bi, bj }
    }),
  ]
  const occupancy = new Map(assignments.map(({ key }) => [key, { taken: new Set<string>(), next: 0 }]))

  let B = 2
  let order = fillOrder(B)
  function place(areaId: string | null): BedPosition {
    const bedKey = areaId !== null && occupancy.has(areaId) ? areaId : COMMONS
    const bed = occupancy.get(bedKey)!
    let tile = order[bed.next++]
    while (bed.taken.has(tile.key)) tile = order[bed.next++]
    bed.taken.add(tile.key)
    if (bed.taken.size >= 0.8 * B * B) {
      B += 1
      order = fillOrder(B)
      // Expanded beds can interleave new tiles with old ones in the fill order.
      for (const other of occupancy.values()) other.next = 0
    }
    return { a: tile.a, b: tile.b, bedKey }
  }

  const replay = trees.map((tree) => ({
    tree,
    time: Date.parse(tree.planted_at),
    // Postgres timestamps can retain precision beyond Date's milliseconds.
    subMs: Number(`0.${tree.planted_at.match(/\.\d{3}(\d+)/)?.[1] ?? ''}`),
  })).sort((a, b) => a.time - b.time || a.subMs - b.subMs || compareIds(a.tree.id, b.tree.id))
  const placed = replay.map(({ tree }) => ({ tree, ...place(tree.area_id) }))
  const usedBeds = new Set(placed.map(({ bedKey }) => bedKey))
  const preview = growing ? place(growing.areaId) : null

  const N = G * B + G - 1
  const beds: Bed[] = assignments.map((bed) => ({
    ...bed,
    i0: bed.bi * (B + 1),
    j0: bed.bj * (B + 1),
    used: usedBeds.has(bed.key),
  }))
  const bedByKey = new Map(beds.map((bed) => [bed.key, bed]))
  function tileAt({ a, b, bedKey }: BedPosition): TilePosition {
    const { i0, j0 } = bedByKey.get(bedKey)!
    return { i: i0 + a, j: j0 + b }
  }

  const placedTrees = placed.map(({ tree, ...position }) => {
    const random = rng(tree.id)
    const base = tree.outcome === 'wilted' ? 0.78 : treeSize(tree.minutes)
    return {
      ...tree,
      ...position,
      ...tileAt(position),
      du: jitter(random, 0.06),
      dv: jitter(random, 0.06),
      size: base * (0.92 + random() * 0.16),
      mirror: random() < 0.4,
    }
  })

  const tiles: Tile[] = []
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const random = rng(`${seasonKey}|${i}|${j}`)
      tiles.push({ i, j, mirror: random() < 0.5, edgeLeft: j === N - 1, edgeRight: i === N - 1 })
    }
  }

  const stakes = beds.filter((bed) => bed.used).map((bed) => {
    const i = bed.i0 + B - 1
    const j = bed.j0 + B - 1
    const random = rng(`${seasonKey}|stake|${bed.key}`)
    return {
      i, j, bedKey: bed.key, name: bed.name,
      du: (i === N - 1 ? 0.32 : 0.68) + jitter(random, 0.06),
      dv: (j === N - 1 ? 0.32 : 0.68) + jitter(random, 0.06),
      size: 2.2,
      mirror: random() < 0.5,
      tilt: jitter(random, 7),
    }
  })
  const growingTile = preview && { ...tileAt(preview), du: 0, dv: 0, bedKey: preview.bedKey }
  return { B, G, N, beds, trees: placedTrees, tiles, lanes: planLanes(B, N, seasonKey), stakes, growingTile }
}
