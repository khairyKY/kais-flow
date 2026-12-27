import { describe, expect, it } from 'vitest'
import { ANCHOR, depth, planPlot, plotSize, spritePoint, tileBox, treeSize, uvToPx } from './plot'
import type { PlotArea, PlotTree } from './plot'

const seasonKey = '2026-winter'
const areas: PlotArea[] = [
  { id: 'study', name: 'Study', sort_order: 1 },
  { id: 'work', name: 'Work', sort_order: 0 },
]

function tree(index: number, area_id: string | null = null, outcome: PlotTree['outcome'] = 'grown'): PlotTree {
  return {
    id: `tree-${index}`,
    species: 'olive',
    outcome,
    minutes: 25,
    planted_at: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
    area_id,
  }
}

function run(trees: readonly PlotTree[], growing?: { areaId: string | null } | null) {
  return planPlot({ trees, areas, seasonKey, growing })
}

describe('plot replay', () => {
  it('fills back to front and expands at four of four and eight of nine trees', () => {
    const trees = Array.from({ length: 9 }, (_, i) => tree(i, null, i === 3 ? 'wilted' : 'grown'))
    expect(run(trees.slice(0, 3))).toMatchObject({ B: 2, N: 8 })
    expect(run(trees.slice(0, 4))).toMatchObject({ B: 3, N: 11 })
    expect(run(trees.slice(0, 7))).toMatchObject({ B: 3, N: 11 })
    expect(run(trees.slice(0, 8))).toMatchObject({ B: 4, N: 14 })
    expect(run(trees).trees.map(({ a, b }) => [a, b])).toEqual([
      [0, 0], [0, 1], [1, 0], [1, 1], [0, 2], [2, 0], [1, 2], [2, 1], [0, 3],
    ])
  })

  it('sorts by instant, preserves sub-millisecond order and breaks instant ties by ID', () => {
    const trees = [
      { ...tree(0), id: 'a', planted_at: '2026-12-01T01:00:00.000002+01:00' },
      { ...tree(0), id: 'c', planted_at: '2026-12-01T00:00:00.000001Z' },
      { ...tree(0), id: 'b', planted_at: '2026-12-01T00:00:00.000001+00:00' },
      { ...tree(0), id: 'd', planted_at: '2026-11-30T23:59:59.999999Z' },
    ]
    expect(run(trees).trees.map(({ id }) => id)).toEqual(['d', 'b', 'c', 'a'])
  })

  it('assigns areas in sidebar order, retains planted Trash areas and uses the commons for missing areas', () => {
    const plan = planPlot({
      trees: [tree(0, 'gone'), tree(1, 'history')],
      areas: [
        ...areas,
        { id: 'alpha', name: 'Alpha', sort_order: 1 },
        { id: 'history', name: 'History', sort_order: 2, deleted_at: '2026-12-03' },
        { id: 'empty-trash', name: 'Empty Trash', deleted_at: '2026-12-03' },
        { id: 'unsorted', name: 'First alphabetically' },
      ],
      seasonKey,
    })
    expect(plan.beds.map(({ key, bi, bj, used }) => [key, bi, bj, used])).toEqual([
      ['commons', 1, 1, true], ['work', 0, 1, false], ['alpha', 1, 2, false],
      ['study', 2, 1, false], ['history', 1, 0, true], ['unsorted', 2, 2, false],
    ])
    expect(plan.trees.map(({ bedKey }) => bedKey)).toEqual(['commons', 'history'])
    expect(plan.stakes.map(({ bedKey }) => bedKey)).toEqual(['commons', 'history'])
  })

  it.each([[8, 3], [9, 5], [24, 5], [25, 7]])('uses the smallest odd grid for %i areas', (count, G) => {
    const areas = Array.from({ length: count }, (_, i) => ({ id: `${i}`, name: `Area ${i}`, sort_order: i }))
    const plan = planPlot({ trees: [], areas, seasonKey })
    const centre = (G - 1) / 2
    expect(plan).toMatchObject({ G, B: 2, N: 3 * G - 1, stakes: [], growingTile: null })
    expect(plan.beds[0]).toMatchObject({ key: 'commons', bi: centre, bj: centre })
    expect(plan.beds.slice(1, 9).map(({ bi, bj }) => [bi - centre, bj - centre])).toEqual([
      [-1, 0], [0, 1], [1, 0], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1],
    ])
    expect(new Set(plan.beds.map(({ bi, bj }) => `${bi}|${bj}`)).size).toBe(count + 1)
  })

  it.each([['study', 3], [null, 7], ['missing', 3]] as const)(
    'projects the next tree in %s and uses the expanded grid throughout', (areaId, count) => {
      const trees = Array.from({ length: count }, (_, i) => tree(i, areaId))
      const withoutPreview = run(trees)
      const preview = run(trees, { areaId })
      const planted = run([...trees, tree(count, areaId)])
      expect(preview.B).toBe(withoutPreview.B + 1)
      expect(preview).toMatchObject({ B: planted.B, G: planted.G, N: planted.N })
      expect(preview.trees).toEqual(planted.trees.slice(0, -1))
      expect(preview.tiles).toEqual(planted.tiles)
      expect(preview.lanes).toEqual(planted.lanes)
      expect(preview.stakes).toEqual(planted.stakes)
      const { i, j, bedKey } = planted.trees[count]
      expect(preview.growingTile).toEqual({ i, j, bedKey, du: 0, dv: 0 })
    },
  )

  it('reserves a tile in an empty bed without marking it used', () => {
    const plan = run([], { areaId: 'work' })
    expect(plan.growingTile).toEqual({ i: 0, j: 3, bedKey: 'work', du: 0, dv: 0 })
    expect(plan.beds.find(({ key }) => key === 'work')?.used).toBe(false)
    expect(plan.stakes).toEqual([])
  })

  it('reserves the same bed as a first real tree in a known Trash area', () => {
    const areas = Array.from({ length: 8 }, (_, i) => ({ id: `area-${i}`, name: `Area ${i}` }))
    const archived = { id: 'archive', name: 'Archive', deleted_at: '2026-12-03' }
    const input = { areas: [...areas, archived], trees: [], seasonKey }
    expect(planPlot(input).G).toBe(3)
    const preview = planPlot({ ...input, growing: { areaId: archived.id } })
    const planted = planPlot({ ...input, trees: [tree(0, archived.id)] })
    const { i, j, bedKey } = planted.trees[0]
    expect(preview.G).toBe(5)
    expect(preview.growingTile).toMatchObject({ i, j, bedKey })
    expect(preview.stakes).toEqual([])
  })

  it('produces a deterministic plan regardless of input ordering', () => {
    const tiedAreas = [...areas, { id: 'work-2', name: 'Work', sort_order: 0 }]
    const trees = [tree(0, 'study'), tree(1, 'work'), tree(2, 'work-2'), tree(3), tree(4, 'study')]
    const input = { trees, areas: tiedAreas, seasonKey }
    const plan = planPlot(input)
    expect(planPlot(input)).toEqual(plan)
    expect(planPlot({ ...input, trees: [...trees].reverse(), areas: [...tiedAreas].reverse() })).toEqual(plan)
    const nextSeason = planPlot({ ...input, seasonKey: '2027-spring' })
    expect(nextSeason.trees).toEqual(plan.trees)
    expect(nextSeason.tiles).not.toEqual(plan.tiles)
    expect(nextSeason.lanes).not.toEqual(plan.lanes)
  })

  it('keeps earlier local positions and avoids overlaps and lanes in 320 seeded histories', () => {
    let seed = 20261227
    const randomInt = (max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 4294967296 * max)
    }

    for (let trial = 0; trial < 320; trial++) {
      const areas = Array.from({ length: 1 + randomInt(18) }, (_, i) => ({ id: `area-${i}`, name: `Area ${i}` }))
      const keys = [...areas.map(({ id }) => id), null, 'missing']
      const preferredArea = keys[randomInt(keys.length)]
      const trees = Array.from({ length: 20 + randomInt(81) }, (_, i) =>
        tree(i, randomInt(3) === 0 ? preferredArea : keys[randomInt(keys.length)], randomInt(5) === 0 ? 'wilted' : 'grown'))
      const input = { trees, areas, seasonKey }
      const cut = 1 + randomInt(trees.length - 1)
      const prefix = planPlot({ ...input, trees: trees.slice(0, cut) })
      const full = planPlot(input)

      const local = ({ id, a, b, bedKey }: (typeof full.trees)[number]) => ({ id, a, b, bedKey })
      expect(full.trees.slice(0, cut).map(local), `history ${trial}`).toEqual(prefix.trees.map(local))
      const occupied = full.trees.map(({ i, j }) => `${i}|${j}`)
      const lanes = new Set(full.lanes.map(({ i, j }) => `${i}|${j}`))
      expect(new Set(occupied).size, `history ${trial}`).toBe(trees.length)
      expect(occupied.some((tile) => lanes.has(tile)), `history ${trial}`).toBe(false)
    }
  })
})

describe('plot geometry', () => {
  it('joins lane segments along both axes and retains both strips at crossings', () => {
    const { lanes, N } = run([])
    expect(lanes).toHaveLength(4 * N)
    expect(lanes.filter(({ i, j }) => i === 2 && j === 2).map(({ axis }) => axis)).toEqual(['i', 'j'])
    for (const axis of ['i', 'j'] as const) {
      const row = lanes.filter((lane) => lane.axis === axis && lane[axis] === 2)
      const across = axis === 'i' ? 0 : 1
      const along = 1 - across
      for (let t = 1; t < N; t++) {
        const prev = row[t - 1].polygon
        const next = row[t].polygon
        expect(prev[3][across]).toBe(next[0][across])
        expect(prev[2][across]).toBe(next[1][across])
        expect(prev[3][along]).toBe(0.5)
        expect(next[0][along]).toBe(-0.5)
      }
    }
  })

  it('places stakes on the front corners and flags both edges of the outer tiles', () => {
    const { stakes, tiles, N } = run([tree(0, 'study'), tree(1)])
    expect(tiles).toHaveLength(N * N)
    expect(tiles.filter(({ edgeLeft }) => edgeLeft)).toHaveLength(N)
    expect(tiles.filter(({ edgeRight }) => edgeRight)).toHaveLength(N)
    expect(tiles.at(-1)).toMatchObject({ i: N - 1, j: N - 1, edgeLeft: true, edgeRight: true })
    expect(stakes).toMatchObject([{ i: 4, j: 4, size: 2.2 }, { i: 4, j: 7, size: 2.2 }])
    expect(Math.abs(stakes[0].dv - 0.68)).toBeLessThanOrEqual(0.06)
    expect(Math.abs(stakes[1].dv - 0.32)).toBeLessThanOrEqual(0.06)
    expect(stakes.every(({ tilt }) => Math.abs(tilt) <= 7)).toBe(true)
  })

  it('projects the diamond, sprite anchor and plot size at the supplied tile width', () => {
    expect(ANCHOR).toEqual({ x: 0.5, y: 0.883 })
    expect(tileBox(0, 0, 8, 100)).toEqual({ x0: 350, y0: 140 })
    expect(spritePoint(0, 0, 0, 0, 8, 100)).toEqual({ x: 400, y: 165 })
    expect(spritePoint(1, 2, 0.25, -0.25, 8, 100)).toEqual({ x: 375, y: 240 })
    expect(uvToPx(-0.5, 0.5, 100)).toEqual({ x: 0, y: 25 })
    expect(plotSize(8, 100)).toEqual({ width: 800, height: 580 })
    expect(depth({ i: 1, j: 2, du: 0.25, dv: 0 })).toBe(3.25)
  })

  it('scales tree art by minutes and jitters the withered base size', () => {
    expect(treeSize(1)).toBe(0.8)
    expect(treeSize(25)).toBe(0.86)
    expect(treeSize(50)).toBeCloseTo(0.98)
    expect(treeSize(120)).toBe(1.02)
    const [grown, wilted] = [run([tree(0)]).trees[0], run([tree(0, null, 'wilted')]).trees[0]]
    expect(Math.abs(grown.du)).toBeLessThanOrEqual(0.06)
    expect(Math.abs(grown.dv)).toBeLessThanOrEqual(0.06)
    expect(wilted).toMatchObject({ du: grown.du, dv: grown.dv, mirror: grown.mirror })
    expect(wilted.size / 0.78).toBeCloseTo(grown.size / 0.86)
  })
})
