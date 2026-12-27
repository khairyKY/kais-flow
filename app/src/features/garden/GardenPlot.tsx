import {
  memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type FocusEvent, type PointerEvent,
} from 'react'
import { BottomSheet } from '../../components/BottomSheet'
import { EmojiText } from '../../components/EmojiText'
import { splitEmojiSegments } from '../../components/emojiSegments'
import { Icon } from '../../components/Icon'
import { Button } from '../../components/kit'
import { useAppZone } from '../../lib/appZone'
import { useMotionEnabled } from '../../lib/motion'
import { useEscapeStack } from '../../lib/overlayStack'
import type { seasonOf } from '../../lib/seasons'
import type { GardenPlant, Task } from '../../lib/types'
import { uiZoom } from '../../lib/uiScale'
import { timeText } from '../calendar/eventTime'
import { useOpenTask } from '../tasks/openTask'
import { GrowingTree } from './GrowingTree'
import {
  ANCHOR, depth, plotSize, spritePoint, tileBox, treeSize, uvToPx,
  type Bed, type GrowingTile, type PlacedTree, type Plan, type Stake,
} from './plot'
import { DEFAULT_SPECIES, formatMinutes, plantSrc, speciesById, WITHERED_SRC, type Stage } from './species'
import './garden.css'

const ART = '/ds/assets/garden/'
const EMPTY_TASKS: readonly Task[] = []
type Point = { x: number; y: number }
type Camera = Point & { zoom: number }
type TilePoint = Pick<GrowingTile, 'i' | 'j' | 'du' | 'dv'>
type Tree = PlacedTree<GardenPlant>
const FIT: Camera = { x: 0, y: 0, zoom: 1 }
const clampZoom = (zoom: number) => Math.max(0.5, Math.min(2.5, zoom))

function zoomGardenCamera(camera: Camera, factor: number, from: Point, to = from): Camera {
  const zoom = clampZoom(camera.zoom * factor)
  const ratio = zoom / camera.zoom
  return { zoom, x: to.x + (camera.x - from.x) * ratio, y: to.y + (camera.y - from.y) * ratio }
}

function spritePosition(point: Point, size: number): CSSProperties {
  return { left: point.x - size * ANCHOR.x, top: point.y - size * ANCHOR.y, width: size, height: size }
}

const Ground = memo(function Ground({ N, W, tiles, lanes }: Pick<Plan, 'N' | 'tiles' | 'lanes'> & { W: number }) {
  // Tiles overlap by 3 px: with less, a scaled-down plot shows the paper through the seams.
  function box(i: number, j: number, extra = 3) {
    const { x0, y0 } = tileBox(i, j, N, W)
    return { left: x0 - extra / 2, top: y0 - extra / 4, width: W + extra }
  }
  return (
    <div className="garden-ground" aria-hidden>
      <div className="garden-grass">
        {tiles.map(({ i, j, mirror }) => (
          <img key={`${i}-${j}`} className={mirror ? 'garden-mirror' : undefined} src={ART + 'tile-grass.png'} alt="" draggable={false} style={box(i, j)} />
        ))}
      </div>
      <div className="garden-stone">
        {lanes.map(({ i, j, axis, polygon }) => {
          const clip = polygon.map(([u, v]) => {
            const { x, y } = uvToPx(u, v, W)
            return `${x}px ${y}px`
          }).join(', ')
          return <img key={`${i}-${j}-${axis}`} src={ART + 'tile-path.png'} alt="" draggable={false} style={{ ...box(i, j), clipPath: `polygon(${clip})` }} />
        })}
        {tiles.map(({ i, j, edgeLeft, edgeRight }) => (
          (edgeLeft || edgeRight) && <div key={`${i}-${j}`}>
            {edgeLeft && <img src={ART + 'edge-left.png'} alt="" draggable={false} style={box(i, j, 0)} />}
            {edgeRight && <img src={ART + 'edge-right.png'} alt="" draggable={false} style={box(i, j, 0)} />}
          </div>
        ))}
      </div>
    </div>
  )
})

function TileGlow({ point, W, life }: { point: Point; W: number; life: 'steady' | 'finish' | 'night' }) {
  const id = useId()
  return (
    <div className={`garden-glow garden-glow--${life}`} aria-hidden>
      <svg className="garden-glow-tile" viewBox="-.2 -.1 2.4 1.2" style={{ left: point.x - W * 0.6, top: point.y - W * 0.3, width: W * 1.2, height: W * 0.6 }}>
        <defs>
          <radialGradient id={`${id}-light`} cx=".5" cy=".5" r=".6">
            <stop className="garden-glow-centre" offset="0" />
            <stop className="garden-glow-mid" offset=".55" stopOpacity=".85" />
            <stop className="garden-glow-edge" offset="1" stopOpacity=".15" />
          </radialGradient>
          <filter id={`${id}-soft`} x="-.3" y="-.6" width="1.6" height="2.2"><feGaussianBlur stdDeviation=".06" /></filter>
        </defs>
        <polygon className="garden-glow-under" points="1,.08 1.84,.5 1,.92 .16,.5" filter={`url(#${id}-soft)`} opacity=".8" />
        <polygon points="1,0 2,.5 1,1 0,.5" fill={`url(#${id}-light)`} />
      </svg>
      <div className="garden-glow-column" style={{ left: point.x - W * 0.55, top: point.y - W * 1.25, width: W * 1.1, height: W * 1.25 }} />
    </div>
  )
}

function StakeSprite({ stake, point, W }: { stake: Stake; point: Point; W: number }) {
  const size = stake.size * W
  const label = splitEmojiSegments(stake.name).map((segment) => segment.type === 'text' ? segment.value : '').join('').trim()
  // The display serif runs about 0.6 em a letter (wider in m and w): shrink to the board, then clip.
  const fontSize = W * Math.max(0.055, Math.min(0.1, 0.56 / Math.max(1, Array.from(label).length)))
  return (
    <div className="garden-sprite" aria-hidden style={{ ...spritePosition(point, size), rotate: `${stake.tilt}deg` }}>
      <span className="garden-contact garden-contact--stake" />
      <img className={`garden-sprite-ink${stake.mirror ? ' garden-mirror' : ''}`} src={ART + 'stake.png'} alt="" draggable={false} />
      <span className="garden-stake-name" style={{ top: size * (ANCHOR.y - 0.233), maxWidth: W * 0.4, fontSize, rotate: stake.mirror ? '12deg' : '-12deg' }}>{label}</span>
    </div>
  )
}

const TreeSprite = memo(function TreeSprite({ tree, N, W, dateFormat, area, arrival, selected, onSelect, onFocus }: {
  tree: Tree; N: number; W: number; dateFormat: Intl.DateTimeFormat; area: string
  arrival: boolean; selected: boolean
  onSelect?: (id: string, trigger: HTMLButtonElement) => void
  onFocus?: (event: FocusEvent<HTMLButtonElement>, centre: Point) => void
}) {
  const size = W * tree.size
  const position = spritePoint(tree.i, tree.j, tree.du, tree.dv, N, W)
  const species = speciesById(tree.species) ?? speciesById(DEFAULT_SPECIES)!
  const wilted = tree.outcome === 'wilted'
  return (
    <div className="garden-sprite" style={spritePosition(position, size)}>
      <div className={arrival ? 'garden-picture-in' : undefined}>
        <span className="garden-contact" aria-hidden />
        <img className={`garden-sprite-ink${tree.mirror ? ' garden-mirror' : ''}`} src={wilted ? WITHERED_SRC : plantSrc(species.id, 'grown')} alt="" aria-hidden draggable={false} />
      </div>
      {onSelect && (
        <button
          type="button"
          className={`garden-tree-hit${wilted ? ' garden-tree-hit--wilted' : ''}`}
          aria-label={`${species.name}, ${wilted ? 'withered after ' : ''}${tree.minutes} ${tree.minutes === 1 ? 'minute' : 'minutes'}, ${dateFormat.format(new Date(tree.planted_at))}, ${area}`}
          aria-expanded={selected}
          onClick={(event) => onSelect(tree.id, event.currentTarget)}
          onFocus={(event) => onFocus?.(event, position)}
        />
      )}
    </div>
  )
})

function TreeDetails({ tree, dateFormat, zone, area, task, onTask }: {
  tree: Tree; dateFormat: Intl.DateTimeFormat; zone: string; area: string; task?: Task; onTask: () => void
}) {
  const openTask = useOpenTask()
  const planted = new Date(tree.planted_at)
  return (
    <div className="garden-tree-details">
      <p>{tree.outcome === 'wilted' ? 'Given up after ' : ''}{formatMinutes(tree.minutes)} · <EmojiText text={area} /></p>
      <p><time dateTime={tree.planted_at}>{dateFormat.format(planted)} · {timeText(planted, zone)}</time></p>
      {task && (
        <a href={`/tasks/${task.id}`} onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          openTask(task.id, undefined, event.currentTarget)
          onTask()
        }}>
          {task.completed_at && <Icon name="check" size={14} label="Done" />}<EmojiText text={task.title} />
        </a>
      )}
    </div>
  )
}

type Sprite =
  | { kind: 'tree'; item: Tree }
  | { kind: 'stake'; item: Stake }
  | { kind: 'growing'; item: GrowingTile }

function bedCentre(bed: Bed, plan: Pick<Plan, 'B' | 'N'>, W: number): Point {
  return spritePoint(bed.i0, bed.j0, (plan.B - 1) / 2, (plan.B - 1) / 2, plan.N, W)
}

export const GardenPlot = memo(function GardenPlot({
  plan, W, season, mode, focusTile, growing, growingMinutes = 25, arrivalId, bedKey, onFit, phone = false, tasks = EMPTY_TASKS,
}: {
  plan: Plan<GardenPlant>
  W: number
  season: ReturnType<typeof seasonOf>
  mode: 'full' | 'window' | 'night'
  focusTile?: TilePoint | null
  growing?: { species: string; stage: Stage } | null
  growingMinutes?: number
  arrivalId?: string | null
  bedKey?: string | null
  onFit?: () => void
  phone?: boolean
  tasks?: readonly Task[]
}) {
  const full = mode === 'full'
  const zone = useAppZone()
  const motion = useMotionEnabled()
  const viewport = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const card = useRef<HTMLElement>(null)
  const titleId = useId()
  const summaryId = useId()
  const [view, setView] = useState({ width: 0, height: 0 })
  const [offset, setOffset] = useState({ bedKey, camera: FIT })
  if (offset.bedKey !== bedKey) setOffset({ bedKey, camera: FIT })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const points = useRef(new Map<number, Point>())
  const dragged = useRef(false)
  const selected = plan.trees.find((tree) => tree.id === selectedId)
  const bedNames = useMemo(() => new Map(plan.beds.map((bed) => [bed.key, bed.name])), [plan.beds])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' }), [zone])
  const size = plotSize(plan.N, W)
  const fit = Math.min(mode === 'night' ? Infinity : 1.5, Math.max(1, view.width - 24) / size.width, Math.max(1, view.height - 24) / (size.height - 0.4 * W))
  const scale = mode === 'window' ? 1 : fit * offset.camera.zoom
  const bed = full ? plan.beds.find((entry) => entry.key === bedKey) : undefined
  const centre = bed ? bedCentre(bed, plan, W) : { x: size.width / 2, y: size.height / 2 + 0.2 * W } // the land and the back row's crowns, balanced
  const arrival = plan.trees.find((tree) => tree.id === arrivalId)
  const hasGrowing = !!growing && !!plan.growingTile
  const grownFresh = arrival?.outcome === 'grown' && motion
  const glowTile = (hasGrowing ? plan.growingTile : grownFresh ? arrival : null) ?? null
  const target = mode === 'window' ? focusTile ?? plan.growingTile : null
  const windowCentre = target ? spritePoint(target.i, target.j, 0, 0, plan.N, W) : centre
  const origin = mode === 'window'
    ? { x: view.width / 2 - windowCentre.x, y: view.height * 0.62 - windowCentre.y }
    : { x: view.width / 2 - centre.x * scale + offset.camera.x, y: view.height / 2 - centre.y * scale + offset.camera.y }
  const sprites = useMemo(() => {
    const items: Sprite[] = [
      ...plan.trees.map((item): Sprite => ({ kind: 'tree', item })),
      ...plan.stakes.map((item): Sprite => ({ kind: 'stake', item })),
    ]
    if (hasGrowing && plan.growingTile) items.push({ kind: 'growing', item: plan.growingTile })
    return items.sort((a, b) => depth(a.item) - depth(b.item) || a.item.i - b.item.i)
  }, [plan.trees, plan.stakes, plan.growingTile, hasGrowing])
  const withered = useMemo(() => plan.trees.filter((tree) => tree.outcome === 'wilted').length, [plan.trees])
  const cardOpen = Boolean(selected)

  useLayoutEffect(() => {
    if (cardOpen && !phone) card.current?.focus({ preventScroll: true })
  }, [selectedId, cardOpen, phone])

  useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    const measure = () => setView({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = viewport.current
    if (!full || !node) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = node.getBoundingClientRect()
      const z = uiZoom()
      const anchor = { x: (event.clientX - bounds.left) / z - node.clientWidth / 2, y: (event.clientY - bounds.top) / z - node.clientHeight / 2 }
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientHeight : 1)
      setOffset((current) => ({ ...current, camera: zoomGardenCamera(current.camera, Math.exp(-delta * 0.002), anchor) }))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [full])

  function pointerPoint(event: PointerEvent<HTMLDivElement>): Point {
    const node = event.currentTarget
    const bounds = node.getBoundingClientRect()
    const z = uiZoom()
    return { x: (event.clientX - bounds.left) / z - node.clientWidth / 2, y: (event.clientY - bounds.top) / z - node.clientHeight / 2 }
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const active = points.current
    if (active.size === 0) dragged.current = false
    if (active.size === 2) return
    active.set(event.pointerId, pointerPoint(event))
    if (active.size === 2) {
      dragged.current = true
      for (const id of active.keys()) event.currentTarget.setPointerCapture(id)
    }
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = points.current
    const before = active.get(event.pointerId)
    if (!before) return
    const after = pointerPoint(event)
    const distance = Math.hypot(after.x - before.x, after.y - before.y)
    if (!dragged.current && distance < 5) return
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId)
    dragged.current = true
    const other = Array.from(active).find(([id]) => id !== event.pointerId)?.[1]
    active.set(event.pointerId, after)
    setOffset((current) => {
      const camera = current.camera
      if (!other) return { ...current, camera: { ...camera, x: camera.x + after.x - before.x, y: camera.y + after.y - before.y } }
      const oldDistance = Math.max(1, Math.hypot(before.x - other.x, before.y - other.y))
      const newDistance = Math.max(1, Math.hypot(after.x - other.x, after.y - other.y))
      const from = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 }
      const to = { x: (after.x + other.x) / 2, y: (after.y + other.y) / 2 }
      return { ...current, camera: zoomGardenCamera(camera, newDistance / oldDistance, from, to) }
    })
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    points.current.delete(event.pointerId)
  }

  function closeCard() {
    setSelectedId(null)
    trigger.current?.focus({ preventScroll: true })
  }
  useEscapeStack(full && !phone && !!selected, closeCard)

  function showTree(id: string, button: HTMLButtonElement) {
    trigger.current = button
    setSelectedId(id)
  }

  function showFocusedTree(event: FocusEvent<HTMLButtonElement>, point: Point) {
    const node = viewport.current
    if (!node || !event.currentTarget.matches(':focus-visible')) return
    const frame = node.getBoundingClientRect()
    const hit = event.currentTarget.getBoundingClientRect()
    if (hit.left >= frame.left && hit.right <= frame.right && hit.top >= frame.top && hit.bottom <= frame.bottom) return
    setOffset((current) => ({
      ...current,
      camera: { ...current.camera, x: (centre.x - point.x) * scale, y: (centre.y - point.y + W * 0.35) * scale },
    }))
  }

  const sceneName = `${season.label} garden`
  const treeName = selected && (speciesById(selected.species)?.name ?? 'Tree')
  const details = selected && (
    <TreeDetails tree={selected} dateFormat={dateFormat} zone={zone} area={bedNames.get(selected.bedKey) ?? 'Commons'}
      task={tasks.find((task) => task.id === selected.task_id && !task.deleted_at)}
      onTask={() => { if (phone) setSelectedId(null) }} />
  )
  return (
    <div className={`garden-plot garden-plot--${mode}${phone ? ' garden-plot--phone' : ''}`}>
      <div className="garden-plot-frame">
        <div
          ref={viewport}
          className={`garden-viewport garden-season--${season.season}`}
          role="group"
          aria-label={sceneName}
          aria-describedby={summaryId}
          onPointerDown={full ? pointerDown : undefined}
          onPointerMove={full ? pointerMove : undefined}
          onPointerUp={full ? pointerEnd : undefined}
          onPointerCancel={full ? pointerEnd : undefined}
          onPointerLeave={full ? (event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) pointerEnd(event)
          } : undefined}
          onClickCapture={full ? (event) => {
            if (dragged.current && event.detail > 0) event.stopPropagation()
          } : undefined}
        >
          <span id={summaryId} className="garden-sr-only">{plan.trees.length} {plan.trees.length === 1 ? 'tree' : 'trees'}, {withered} withered</span>
          <div className="garden-scene" style={{ ...size, transform: `translate(${origin.x}px, ${origin.y}px) scale(${scale})` }}>
            <Ground N={plan.N} W={W} tiles={plan.tiles} lanes={plan.lanes} />
            {glowTile && <TileGlow key={hasGrowing ? 'preview' : arrivalId} point={spritePoint(glowTile.i, glowTile.j, 0, 0, plan.N, W)} W={W}
              life={hasGrowing ? 'steady' : mode === 'night' ? 'night' : 'finish'} />}
            {sprites.map((sprite) => {
              if (sprite.kind === 'tree') {
                return <TreeSprite key={sprite.item.id} tree={sprite.item} N={plan.N} W={W} dateFormat={dateFormat} area={bedNames.get(sprite.item.bedKey) ?? 'Commons'}
                  arrival={mode !== 'night' && motion && arrivalId === sprite.item.id} selected={selectedId === sprite.item.id}
                  onSelect={full ? showTree : undefined} onFocus={full ? showFocusedTree : undefined} />
              }
              const { i, j, du, dv } = sprite.item
              const point = spritePoint(i, j, du, dv, plan.N, W)
              if (sprite.kind === 'stake') return <StakeSprite key={`stake-${sprite.item.bedKey}`} stake={sprite.item} point={point} W={W} />
              const width = treeSize(growingMinutes) * W
              return growing && (
                <div key="growing" className="garden-sprite" style={spritePosition(point, width)}>
                  <span className="garden-contact" aria-hidden />
                  <GrowingTree species={growing.species} stage={growing.stage} size={width} className="garden-plot-growing" />
                </div>
              )
            })}
          </div>
        </div>
        {full && (
          <div className="garden-zoom" role="group" aria-label="Garden zoom">
            <Button variant="ghost" aria-label="Zoom out" disabled={offset.camera.zoom <= 0.5} onClick={() => {
              setOffset((current) => ({ ...current, camera: zoomGardenCamera(current.camera, 1 / 1.25, { x: 0, y: 0 }) }))
            }}>−</Button>
            <Button variant="ghost" aria-label="Zoom in" disabled={offset.camera.zoom >= 2.5} onClick={() => {
              setOffset((current) => ({ ...current, camera: zoomGardenCamera(current.camera, 1.25, { x: 0, y: 0 }) }))
            }}>+</Button>
            <Button variant="ghost" onClick={() => { setOffset({ bedKey, camera: FIT }); onFit?.() }}>Fit</Button>
          </div>
        )}
      </div>
      {full && selected && (phone ? (
        <BottomSheet title={treeName} onClose={closeCard}>{() => details}</BottomSheet>
      ) : (
        <aside ref={card} tabIndex={-1} className="garden-tree-card" aria-labelledby={titleId}>
          <div className="garden-tree-card-heading">
            <img src={selected.outcome === 'wilted' ? WITHERED_SRC : plantSrc(speciesById(selected.species)?.id ?? DEFAULT_SPECIES, 'grown')} alt="" width={38} height={38} />
            <h2 id={titleId}>{treeName}</h2>
            <Button variant="ghost" icon={<Icon name="close" size={18} />} aria-label="Close tree details" onClick={closeCard} />
          </div>
          {details}
        </aside>
      ))}
    </div>
  )
})
