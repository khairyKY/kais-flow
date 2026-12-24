// The motion of the day's drawings (./draw), on the Web Animations API. Every end state is the resting
// markup, so with Effects off or reduced motion nothing here runs and the marks are simply there.
import { uiZoom } from '../../lib/uiScale'
import { FLOWER, type Written } from './draw'

const OPEN = 'cubic-bezier(0.3, 0, 0.1, 1)'
const SOFT = 'cubic-bezier(0.4, 0, 0.2, 1)'
const GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const DRAWN: Keyframe[] = [{ strokeDasharray: '1 2', strokeDashoffset: 1 }, { strokeDasharray: '1 2', strokeDashoffset: 0 }]
const go = (el: Element | null | undefined, frames: Keyframe[], o: KeyframeAnimationOptions) => el?.animate(frames, { fill: 'backwards', easing: OPEN, ...o })

/** Petal by petal, the outer ring first. */
function bloom(root: Element, { delay = 0, each = 1150, gap = 120 } = {}): void {
  const petals = root.querySelectorAll<SVGGElement>('.dm-petal')
  ;[1, 3, 0, 4, 2, 6, 8, 5, 9, 7].forEach((n, i) => {
    const p = petals[n]
    const a = Number(p?.dataset.a)
    go(p, [{ transform: `rotate(${a * 0.1}deg) scale(0.4, 0.9)` }, { transform: `rotate(${a}deg)` }], { duration: each + i * 25, delay: delay + i * gap, easing: 'cubic-bezier(0.3, 0, 0.15, 1)' })
  })
  go(root.querySelector('.dm-heart'), [{ opacity: 0, transform: 'scale(0.5)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 1200, delay: delay + 700, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
}

/** One thing opens: a leaf's rib, then its blade along it; a bud on its stalk; a small flower. */
export function openPart(g: Element, delay: number): void {
  g.querySelectorAll('.dm-grow').forEach((l) => {
    go(l, [{ transform: 'rotate(-14deg) scale(0.1, 0.05)', opacity: 0 }, { opacity: 1, offset: 0.08 }, { transform: 'rotate(-9deg) scale(0.9, 0.1)', offset: 0.36, easing: 'cubic-bezier(0.2, 0, 0.1, 1)' }, { transform: 'none' }], { duration: 1500, delay })
    go(l.querySelector('.dm-lv'), [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: 1800, delay })
  })
  go(g.querySelector('.dm-stalk'), DRAWN, { duration: 500, delay: delay + 150 })
  g.querySelectorAll('.dm-bud > path').forEach((p) => go(p, [{ transform: 'scale(0.15, 0.3)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'none', opacity: 1 }], { duration: 1100, delay: delay + 480 }))
  const head = g.querySelector('.dm-head')
  if (!head) return
  go(head, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: delay + 300 })
  bloom(head, { delay: delay + 300, each: 800, gap: 60 })
}

/** The whole vine grows from its root, each thing opening as the tip passes it. */
export function growVine(svg: Element, n: number, duration: number, delay = 0): void {
  const run = svg.querySelector<SVGPathElement>('.dm-run')
  go(run, [{ strokeDashoffset: 1 }, { strokeDashoffset: run?.style.strokeDashoffset ?? 0 }], { duration, delay, easing: 'cubic-bezier(0.35, 0, 0.2, 1)' })
  svg.querySelectorAll('.dm-shoot').forEach((l, i) => go(l, [{ transform: 'scale(0.05)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { transform: 'none' }], { duration: 900, delay: delay + 200 + i * 90 }))
  svg.querySelectorAll('.dm-part').forEach((g, i) => openPart(g, delay + duration * (0.2 + (0.62 * (i + 1)) / Math.max(1, n))))
}

/** The pen writes: a rest between words, a longer one between lines. Returns when it lifts (ms). */
export function write(root: Element, words: Written['words'], delay = 0, pace = 46): number {
  const pens = root.querySelectorAll('.dm-pen')
  const text = root.querySelectorAll('.dm-word')
  let t = delay
  words.forEach((w, i) => {
    if (i && words[i - 1].line !== w.line) t += pace * 6
    const d = pace * (w.n + 1.2)
    go(pens[i], [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: d, delay: t, easing: 'cubic-bezier(0.4, 0.1, 0.5, 0.95)' })
    go(text[i], [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0.88 }], { duration: d + 900, delay: t }) // the ink dries
    t += d + pace * 2
  })
  return t
}

// ── The Goal's moment ──
/** The goal the user just ticked (tasks/api completeOne), for the page that draws its flower: only a real
 * tick blooms large, never a load, a sync or an Undo. */
let ticked: string | null = null
export const noteGoalTick = (id: string) => void (ticked = id)
export function takeGoalTick(id: string): boolean {
  if (ticked !== id) return false
  ticked = null
  return true
}

const box = (el: Element, z: number) => {
  const r = el.getBoundingClientRect()
  return { x: r.left / z, y: r.top / z, w: r.width / z, h: r.height / z }
}

/** The page steps back (a veil in its own ground colour, cut out around `keep`) while `big` opens over the
 * resting flower and settles into it. Any press, wheel or key lets go at once: it never holds anyone up. */
function stage(resting: Element, keep: (Element | null | undefined)[], big: HTMLElement, T: number, veilTo: number): void {
  const z = uiZoom()
  const layer = document.createElement('div')
  layer.className = 'dm-stage'
  layer.setAttribute('aria-hidden', 'true')
  const veil = document.createElement('div')
  veil.className = 'dm-veil'
  layer.append(veil, big)
  document.body.append(layer)
  const main = document.querySelector('.app-main-content')
  const kept = keep.filter((el): el is Element => !!el)
  let frame = 0
  let cut = ''
  const home = box(resting, z)
  const fit = () => {
    const m = main ? box(main, z) : { x: 0, y: 0, w: innerWidth / z, h: innerHeight / z }
    const hole = (el: Element) => {
      const b = box(el, z)
      const q = Math.min(18, b.h / 2)
      return `M${b.x + q} ${b.y}H${b.x + b.w - q}a${q} ${q} 0 0 1 ${q} ${q}V${b.y + b.h - q}a${q} ${q} 0 0 1 ${-q} ${q}H${b.x + q}a${q} ${q} 0 0 1 ${-q} ${-q}V${b.y + q}a${q} ${q} 0 0 1 ${q} ${-q}Z`
    }
    const next = `path(evenodd, "M${m.x} ${m.y}h${m.w}v${m.h}h${-m.w}Z${kept.map(hole).join('')}")`
    if (next !== cut) {
      veil.style.clipPath = cut = next
      // The page can move under it (the goal card grows its line, the Now card moves on): the flower goes along.
      const r = box(resting, z)
      big.style.translate = `${r.x - home.x}px ${r.y - home.y}px`
    }
    frame = requestAnimationFrame(fit)
  }
  fit()
  const all = [
    veil.animate([{ opacity: 0, easing: SOFT }, { opacity: veilTo, offset: 0.17 }, { opacity: veilTo, offset: 0.76, easing: SOFT }, { opacity: 0 }], { duration: T, fill: 'both' }),
    resting.animate([{ opacity: 0 }, { opacity: 0 }], { duration: T - 60 }),
  ]
  const events = ['pointerdown', 'wheel', 'keydown', 'touchmove'] as const
  const end = () => {
    cancelAnimationFrame(frame)
    events.forEach((e) => window.removeEventListener(e, leave, true))
    all.forEach((a) => a.cancel())
    layer.remove()
  }
  const leave = () => {
    events.forEach((e) => window.removeEventListener(e, leave, true))
    all[1].cancel()
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).finished.then(end, end)
  }
  // The tick that began this is still on its way up through the window: listen from the next frame on.
  requestAnimationFrame(() => events.forEach((e) => window.addEventListener(e, leave, { capture: true, passive: true })))
  all[0].finished.then(end, () => {})
}

const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.top > 0 && r.bottom < innerHeight
}

/** M3: the flower opens large over its place on the vine, then settles into it. */
export function bloomGoal(vineEl: SVGSVGElement, part: Element, goalRow: Element | null): void {
  const head = part.querySelector('.dm-head')
  if (!head || !onScreen(vineEl)) return // scrolled away: it opens quietly on the vine
  const z = uiZoom()
  const K = 3.5
  const T = 5400
  const disc = box(head.querySelector('.dm-disc')!, z)
  const size = 60 * K * (box(vineEl, z).w / vineEl.viewBox.baseVal.width)
  const big = document.createElement('div')
  big.className = 'dm-big'
  big.innerHTML = `<svg viewBox="0 0 60 60"><g transform="translate(30 30)">${head.innerHTML}</g></svg>`
  Object.assign(big.style, { left: `${disc.x + disc.w / 2 - size / 2}px`, top: `${disc.y + disc.h / 2 - size / 2}px`, width: `${size}px`, height: `${size}px` })
  stage(head, [vineEl, goalRow], big, T, 0.66)
  go(big, [{ transform: 'scale(0.05)', opacity: 0 }, { transform: 'scale(0.05)', opacity: 0, offset: 0.17 }, { transform: 'scale(0.1)', opacity: 1, offset: 0.19, easing: OPEN }, { transform: 'scale(1)', offset: 0.46 }, { transform: 'scale(1)', offset: 0.77, easing: 'cubic-bezier(0.5, 0, 0.15, 1)' }, { transform: `scale(${1 / K})`, opacity: 1 }], { duration: T, fill: 'both' })
  bloom(big, { delay: 1500 })
}

/** M2: the flower is drawn large, line by line, washed with colour, and settles onto the goal's card. */
export function inkGoal(resting: Element, goalRow: Element | null): void {
  if (!onScreen(resting)) return
  const z = uiZoom()
  const K = 2.5
  const T = 5200
  const r = box(resting, z)
  const big = document.createElement('div')
  big.className = 'dm-big is-standing'
  big.innerHTML = FLOWER
  Object.assign(big.style, { left: `${r.x + r.w - r.w * K}px`, top: `${r.y + r.h - r.h * K}px`, width: `${r.w * K}px`, height: `${r.h * K}px` })
  stage(resting, [goalRow], big, T, 0.5)
  go(big, [{ transform: 'none' }, { transform: 'none', offset: 0.76, easing: 'cubic-bezier(0.5, 0, 0.15, 1)' }, { transform: `scale(${1 / K})` }], { duration: T, fill: 'both', easing: GLIDE })
  big.querySelectorAll('.dm-stem, .dm-blade, .dm-rib, .dm-lv, .dm-sepal, .dm-petal-fill, .dm-vein').forEach((p, i) => {
    p.setAttribute('pathLength', '1')
    go(p, DRAWN, { duration: p.matches('.dm-stem, .dm-petal-fill') ? 620 : 380, delay: 250 + i * 34, easing: 'cubic-bezier(0.4, 0, 0.4, 1)' })
  })
  big.querySelectorAll('.dm-blade, .dm-sepal, .dm-petal-fill, .dm-petal-deep').forEach((p, i) => go(p, [{ fillOpacity: 0 }, { fillOpacity: getComputedStyle(p).fillOpacity }], { duration: 1300, delay: 1500 + ((i * 53) % 420), easing: 'cubic-bezier(0.3, 0, 0.3, 1)' }))
  go(big.querySelector('.dm-heart'), [{ opacity: 0 }, { opacity: 1 }], { duration: 700, delay: 1700 })
}
