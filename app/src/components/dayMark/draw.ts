// The day's drawings (Kai's picks, 2026-12-24: M3 "Something grows" for Bubbly, M2 "By hand" for Glass),
// ported from design-export/heartfelt-motion/{kit,m2,m3}.js. SVG as strings: no React, no motion, every
// drawing seeded, so the same day always draws the same vine. Colours live in dayMark.css (tokens).
export type MarkKind = 'leaf' | 'top' | 'goal'

export const VINE_W = 362
export const VINE_H = 48

export function rng(seed: string): () => number {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h ^= h >>> 13
    return ((h >>> 0) % 10000) / 10000
  }
}
const f = (n: number) => Number(n.toFixed(2))
export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Ten uneven petals around a foreshortened head. `data-a` is where each one opens to (./play bloom). */
export function head(seed: string, L = 21): string {
  const r = rng(seed)
  const back: string[] = []
  const front: string[] = []
  for (let i = 0; i < 10; i++) {
    const isBack = i < 5
    const a = (i % 5) * 72 + (isBack ? 36 : 0) - 144 + (r() - 0.5) * 13
    const l = L * (isBack ? 1 : 0.86) * (0.93 + r() * 0.13)
    const w = l * (0.36 + r() * 0.06)
    const n = (r() - 0.5) * 0.14 * w
    const d = `M0 0C${f(-w * 0.72)} ${f(-l * 0.26)} ${f(-w * 1.12)} ${f(-l * 0.72)} ${f(-w * 0.5)} ${f(-l * 0.95)}Q${f(-w * 0.2)} ${f(-l * 1.05)} ${f(n)} ${f(-l * 0.94)}Q${f(w * 0.24)} ${f(-l * 1.06)} ${f(w * 0.52)} ${f(-l * 0.94)}C${f(w * 1.1)} ${f(-l * 0.7)} ${f(w * 0.7)} ${f(-l * 0.24)} 0 0Z`
    const vein = [-0.34, 0, 0.32].map((k) => `M${f(k * w * 0.2)} ${f(-l * 0.2)}Q${f(k * w * 0.9)} ${f(-l * 0.5)} ${f(k * w * 1.05)} ${f(-l * (0.8 - Math.abs(k) * 0.25))}`).join('')
    ;(isBack ? back : front).push(`<g class="dm-petal" data-a="${f(a)}" style="transform:rotate(${f(a)}deg)"><path class="dm-petal-fill${isBack ? ' is-back' : ''}" d="${d}"/><path class="dm-petal-deep" d="M0 0C${f(-w * 0.5)} ${f(-l * 0.2)} ${f(-w * 0.36)} ${f(-l * 0.42)} 0 ${f(-l * 0.5)}C${f(w * 0.36)} ${f(-l * 0.42)} ${f(w * 0.5)} ${f(-l * 0.2)} 0 0Z"/><path class="dm-vein" d="${vein}"/></g>`)
  }
  let st = ''
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * 6.283 + r() * 0.3
    const d = L * (0.2 + r() * 0.1)
    const x = f(Math.cos(a) * d)
    const y = f(Math.sin(a) * d)
    st += `<path class="dm-fil" d="M0 0L${x} ${y}"/><circle class="dm-anther" cx="${x}" cy="${y}" r="${f(L * 0.038)}"/>`
  }
  const sep = [-58, -24, 22, 56].map((a) => `<path class="dm-sepal" transform="rotate(${180 + a})" d="M0 0C${f(-L * 0.12)} ${f(-L * 0.12)} ${f(-L * 0.09)} ${f(-L * 0.3)} 0 ${f(-L * 0.4)}C${f(L * 0.1)} ${f(-L * 0.28)} ${f(L * 0.12)} ${f(-L * 0.1)} 0 0Z"/>`).join('')
  return `<g>${sep}</g><g transform="scale(1 .84)">${back.join('')}${front.join('')}<g class="dm-heart"><circle r="${f(L * 0.15)}" class="dm-disc"/>${st}</g></g>`
}

const leafPath = (l: number, w: number) => `M0 0C${f(l * 0.2)} ${f(-w)} ${f(l * 0.62)} ${f(-w * 1.05)} ${f(l)} ${f(-w * 0.1)}C${f(l * 0.7)} ${f(w * 0.72)} ${f(l * 0.26)} ${f(w * 0.74)} 0 0Z`
const leafVeins = (l: number, w: number) => [0.28, 0.46, 0.64].map((t) => `M${f(l * t)} ${f(-w * 0.03)}L${f(l * (t + 0.15))} ${f(-w * 0.55 * (1.2 - t))}M${f(l * t)} ${f(-w * 0.03)}L${f(l * (t + 0.14))} ${f(w * 0.42 * (1.2 - t))}`).join('')
const leaf = (l: number, w: number, cls = '') => `<g class="dm-leaf ${cls}"><path class="dm-blade" d="${leafPath(l, w)}"/><path class="dm-rib" d="M0 0Q${f(l * 0.5)} ${f(-w * 0.22)} ${f(l)} ${f(-w * 0.1)}"/><path class="dm-lv" d="${leafVeins(l, w)}"/></g>`

/** The Goal's own flower, standing: 60 × 72. */
export const FLOWER = `<svg viewBox="0 0 60 72" aria-hidden="true"><path class="dm-stem" d="M31 28C32 42 28 56 22.5 70"/><g transform="translate(28.6 50) rotate(-22)">${leaf(17, 4.6)}</g><g transform="translate(26.2 59) rotate(-158)">${leaf(14, 4)}</g><g transform="translate(31 28) rotate(7)">${head('goal')}</g></svg>`

// ── The vine ──
/** Seven things sit at their natural spacing; past that the vine gathers them in, so any day fits. */
const step = (n: number) => (n <= 7 ? 45 : 315 / n)

export interface Vine {
  /** The stem's path. */
  d: string
  /** Where thing `i` of `n` sits. */
  at(i: number, n: number): { x: number; y: number }
  /** How much of the stem has grown (0–1) with `n` things on it; 0 things = the first shoot. */
  reach(n: number): number
  /** One thing's drawing, around its own (0, 0). */
  part(kind: MarkKind, i: number): string
}
export function vine(day: string): Vine {
  const r = rng(`vine${day}`)
  const a = r() * 6
  const b = r() * 6
  const y = (x: number) => 29 + Math.sin(x * 0.024 + a) * 4.6 + Math.sin(x * 0.061 + b) * 1.8
  const pts: [number, number][] = []
  const len: [number, number][] = []
  let total = 0
  for (let x = 3; x <= VINE_W - 6; x += 5) {
    if (pts.length) total += Math.hypot(5, y(x) - y(x - 5))
    pts.push([x, y(x)])
    len.push([x, total])
  }
  const jit = Array.from({ length: 8 }, () => [r(), r(), r()])
  const node = (i: number, n: number) => 30 + i * step(n) + (jit[i % 8][0] - 0.5) * 12 * (step(n) / 45)
  return {
    d: `M${pts.map((p) => p.map(f).join(' ')).join('L')}`,
    at: (i, n) => ({ x: f(node(i, n)), y: f(y(node(i, n))) }),
    reach: (n) => {
      const x = n ? Math.min(VINE_W - 6, node(n - 1, n) + 21) : 25
      return (len.find((p) => p[0] >= x)?.[1] ?? total) / total
    },
    part: (kind, i) => {
      const j = jit[i % 8]
      const up = i % 2 === 0
      const one = (deg: number, l: number, w: number, cls = '') => `<g transform="rotate(${f(deg)})"><g class="dm-grow">${leaf(l, w, cls)}</g></g>`
      if (kind === 'goal') return `${one(48 + j[1] * 12, 17, 4.8)}<path class="dm-stem dm-stalk" pathLength="1" d="M0 0Q1 -5 4 -11"/><g class="dm-head" transform="translate(4 -11)">${head(`goal${day}`, 14.5)}</g>`
      if (kind === 'top') {
        return `${one(up ? 50 + j[1] * 14 : -52 - j[1] * 14, 18, 5)}<g transform="scale(1 ${up ? 1 : -1})"><path class="dm-stem dm-stalk" pathLength="1" d="M0 0Q3 -6 9 -11"/><g class="dm-bud" transform="translate(9 -11) rotate(38)"><path class="dm-gold" d="M0 0C-4.6 -2.4 -4.2 -8.4 0 -12C4.2 -8.6 4.8 -2.6 0 0Z"/><path class="dm-gold-line" d="M0 -1C-1.6 -4 -1.4 -8 0 -11M0 -1C2 -4 2 -7 1 -10"/><path class="dm-sepal" d="M0 1C-4 0 -4.6 -3.4 -3.4 -5.4C-2.4 -3.4 -1 -2.6 0 -2.4C1.2 -2.6 2.6 -3.4 3.6 -5.2C4.6 -3 4 0 0 1Z"/></g></g>`
      }
      return one((up ? -1 : 1) * (34 + j[1] * 22), 21 + j[2] * 5, 5.6 + j[0] * 1.6, i % 3 === 1 ? 'is-deep' : '')
    },
  }
}
const place = (p: { x: number; y: number }) => `translate(${p.x}px, ${p.y}px)`
export const partHtml = (v: Vine, kind: MarkKind, i: number, n: number) => `<g class="dm-part" data-kind="${kind}" style="transform:${place(v.at(i, n))}">${v.part(kind, i)}</g>`
export const partPlace = (v: Vine, i: number, n: number) => place(v.at(i, n))

/** The whole vine as it stands. `crop` (the pressed one at night) ends the plate where the vine ends. */
export function vineSvg(day: string, kinds: readonly MarkKind[], crop = false): string {
  const v = vine(day)
  const n = kinds.length
  const shoot = (x: number, deg: number, l: number, w: number) => `<g transform="translate(${x} ${f(29 + (v.at(0, 1).y - 29) * 0.6)}) rotate(${deg})"><g class="dm-grow dm-shoot">${leaf(l, w)}</g></g>`
  const w = crop && n ? f(Math.max(210, Math.min(VINE_W, v.at(n - 1, n).x + 34))) : VINE_W
  return `<svg class="dm-vine" preserveAspectRatio="xMinYMid meet" viewBox="0 0 ${w} ${VINE_H}" aria-hidden="true"><path class="dm-stem dm-run" pathLength="1" d="${v.d}" style="stroke-dashoffset:${f(1 - v.reach(n))}"/>${shoot(9, -48, 9, 3)}${shoot(13, 44, 8, 2.7)}${kinds.map((k, i) => partHtml(v, k, i, n)).join('')}</svg>`
}
/** An empty day, kept at night: a seed. */
export const SEED = '<svg class="dm-seedling" viewBox="0 0 30 30" aria-hidden="true"><path class="dm-seed" d="M15 24C10 21 9 13 15 7C22 11 22 21 15 24Z"/><path class="dm-rib" d="M15 23C13.5 18 13.6 13 15 9"/></svg>'

// ── The pen ──
let uid = 0
/** The loop a pen draws round a pressed ⋯, in a box of `size` with the button at its middle. */
export function loopSvg(size: number): string {
  const r = rng('loop')
  const c = size / 2
  const pts: string[] = []
  for (let i = 0; i <= 22; i++) {
    const a = -2.1 + (i / 22) * 6.75
    const d = 17 + i * 0.13 + r() * 0.7
    pts.push(`${f(c + Math.cos(a) * d * 1.06)} ${f(c + Math.sin(a) * d * 0.94)}`)
  }
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><path class="dm-loop" pathLength="1" d="M${pts.join('L')}"/></svg>`
}

/** Only what Caveat can write: anything else (Arabic, emoji) is set in the page's own type instead. */
export const canWrite = (s: string) => /^[\u0020-\u024f\u2013\u2014\u2018\u2019\u201c\u201d\u2026]*$/.test(s)

export interface Written {
  html: string
  /** Each word's length and line, in the order the pen writes them. */
  words: { n: number; line: number }[]
}
/** Handwriting: every word has its own pen path (up and down through its letters) that uncovers it, so it
 * reads as written, not wiped. `measure` is the canvas' own (px width of `s` at `size`). */
export function writeSvg(text: readonly string[], measure: (s: string, size: number) => number, { size = 21, leading = 1.12, max = 300, seed = 'x' } = {}): Written {
  const lines: string[] = []
  for (const line of text) {
    let cur = ''
    for (const w of line.split(' ')) {
      const next = cur ? `${cur} ${w}` : w
      if (cur && measure(next, size) > max) {
        lines.push(cur)
        cur = w
      } else cur = next
    }
    lines.push(cur)
  }
  const widest = Math.max(...lines.map((l) => measure(l, size)))
  if (widest > max) size *= max / widest // one word longer than the line: smaller, never cut
  const r = rng(seed)
  const pad = size * 0.3
  const words: Written['words'] = []
  let html = ''
  lines.forEach((line, li) => {
    let x = pad
    const base = size * 0.92 + li * size * leading
    for (const w of line.split(' ')) {
      const width = measure(w, size)
      const y = base + (r() - 0.5) * size * 0.05
      const id = `dm-w-${++uid}`
      const steps = Math.max(3, Math.round(width / (size * 0.17)))
      const pts: string[] = []
      for (let i = 0; i <= steps; i++) pts.push(`${f(x - size * 0.1 + (width + size * 0.2) * (i / steps))} ${f(i % 2 ? y - size * 0.62 + r() * size * 0.1 : y + size * 0.12 + r() * size * 0.08)}`)
      html += `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${f(max + pad * 3)}" height="${f(lines.length * size * leading + size)}"><path class="dm-pen" pathLength="1" stroke-width="${f(size * 0.56)}" d="M${pts.join('L')}"/></mask><text class="dm-word" mask="url(#${id})" x="${f(x)}" y="${f(y)}" font-size="${f(size)}">${escapeXml(w)}</text>`
      words.push({ n: w.length, line: li })
      x += width + size * 0.25
    }
  })
  const W = f(Math.min(widest, max) + pad * 3 + size * 0.3)
  const H = f(size * (0.92 + (lines.length - 1) * leading + 0.42))
  return { html: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${html}</svg>`, words }
}
