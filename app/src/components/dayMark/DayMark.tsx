// The day's own mark under its date (Kai's picks, 2026-12-24). Bubbly: a small vine; every finished thing is
// a leaf, a Top 3 pick a gold bud, the Goal its flower. Glass: the day is kept in ink; the date's rule and the
// strokes through finished titles are CSS (dayMark.css), the handwriting and the Goal's flower are here.
// Journal draws none of it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { motionOnNow } from '../../lib/motion'
import { themeStyleNow } from '../../lib/theme'
import { Collapse } from '../Collapse'
import { canWrite, FLOWER, partHtml, partPlace, SEED, vine, vineSvg, writeSvg, type Written } from './draw'
import { dayWords, type DayMark as Mark } from './marks'
import { bloomGoal, growVine, inkGoal, openPart, takeGoalTick, write } from './play'
import './dayMark.css'

/** Our own drawings only (./draw); the one user text in them, handwriting, is escaped there. */
function svgOf(html: string): SVGSVGElement {
  const t = document.createElement('template')
  t.innerHTML = html
  return t.content.firstElementChild as SVGSVGElement
}

/** Text in the day's hand. Waits for the hand itself (Caveat); what it can't write (Arabic, emoji) is set in
 * the page's type. `play` = written now, `delay` ms from now; `onEnd(ms)` is called as it starts, with when the pen will lift. */
export function Hand({ lines, size, max, play, delay = 0, pace, className = '', onEnd }: { lines: readonly string[]; size: number; max: number; play?: boolean; delay?: number; pace?: number; className?: string; onEnd?: (ms: number) => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  const text = lines.join('\n')
  const plain = !canWrite(text.replace(/\n/g, ' '))
  const first = useRef({ play, delay, pace, onEnd })
  useEffect(() => {
    const { play, delay, pace, onEnd } = first.current
    if (plain) return void onEnd?.(delay)
    let off = false
    const start = performance.now()
    const draw = () => {
      if (off || !ref.current) return
      const c = document.createElement('canvas').getContext('2d')!
      const hand = getComputedStyle(ref.current).getPropertyValue('--font-hand') // measured in what it's drawn in, fallbacks too
      const w: Written = writeSvg(text.split('\n'), (s, px) => ((c.font = `500 ${px}px ${hand}`), c.measureText(s).width), { size, max, leading: 1.1, seed: text })
      ref.current.replaceChildren(svgOf(w.html))
      const lifts = play && motionOnNow() ? write(ref.current, w.words, Math.max(0, delay - (performance.now() - start)), pace) : 0
      onEnd?.(lifts) // apart from the line above: `?.()` skips its arguments too when nobody waits
    }
    document.fonts.load(`500 ${size}px Caveat`).then(draw, draw)
    return () => {
      off = true
    }
  }, [text, plain, size, max])
  if (plain) return <span className={`dm-plain ${className}`}>{lines.map((l) => <bdi key={l} dir="auto">{l}</bdi>)}</span>
  return <span ref={ref} role="img" aria-label={lines.join(' ')} className={`dm-hand ${className}`} style={{ minHeight: size * 1.34 * lines.length }} />
}

/** What each day had when it was last drawn, so a thing finished on another page still opens its leaf here. */
const seen = new Map<string, ReadonlySet<string>>()
/** The day on screen, and until when: opening another one within the same press is a step to it. */
let lastDay: { day: string; at: number } | null = null
const steppedTo = (day: string) => !!lastDay && lastDay.day !== day && performance.now() - lastDay.at < 1500

/** The page under the date comes in from its own side (dayMark.css dmDay). */
function stepPage(at: Element, on: boolean): void {
  const page = at.closest<HTMLElement>('.tp-home, .td')
  if (!page) return
  page.style.setProperty('--dm-dir', on ? '1' : '-1')
  page.removeAttribute('data-dm-step')
  void page.offsetWidth // restart it when the same page shows yet another day
  page.setAttribute('data-dm-step', '')
}

function DayVine({ day, marks, morning }: { day: string; marks: readonly Mark[]; morning: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const shown = useRef<{ day: string; marks: readonly Mark[] } | null>(null)
  const sig = marks.map((m) => `${m.id}:${m.kind}`).join()
  useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    const prev = shown.current?.day === day ? shown.current.marks : null
    if (prev && prev.map((m) => `${m.id}:${m.kind}`).join() === sig) return
    const v = vine(day)
    const n = marks.length
    const kinds = marks.map((m) => m.kind)
    // Mounting: what was here last time stands; what is new since then opens.
    const before = seen.get(day)
    const had = prev ? prev.length : marks.findIndex((m) => !!before && !before.has(m.id))
    const from = had < 0 ? n : had
    const stepped = steppedTo(day)
    const whole = !prev && (stepped || morning)
    const grown = prev ? n > prev.length && prev.every((m, i) => m.id === marks[i].id && m.kind === marks[i].kind) : from < n
    shown.current = { day, marks }
    seen.set(day, new Set(marks.map((m) => m.id)))
    if (!motionOnNow() || !grown || whole) {
      host.replaceChildren(svgOf(vineSvg(day, kinds)))
      if (motionOnNow() && whole) growVine(host.firstElementChild!, n, morning ? 1500 : 1000, morning ? 450 : 180)
      marks.forEach((m) => takeGoalTick(m.id))
      return
    }
    if (!prev) host.replaceChildren(svgOf(vineSvg(day, kinds.slice(0, from))))
    const svg = host.firstElementChild as SVGSVGElement
    // The things already here make room (a CSS move, dayMark.css), the stem reaches on, the new one opens.
    void svg.getBoundingClientRect()
    svg.querySelectorAll<SVGGElement>('.dm-part').forEach((g, i) => (g.style.transform = partPlace(v, i, n)))
    svg.querySelector<SVGPathElement>('.dm-run')!.style.strokeDashoffset = String(1 - v.reach(n))
    marks.slice(from).forEach((m, k) => {
      const g = svgOf(`<svg>${partHtml(v, m.kind, from + k, n)}</svg>`).firstElementChild!
      svg.append(g)
      openPart(g, 560 + k * 260)
      if (takeGoalTick(m.id)) bloomGoal(svg, g, document.getElementById(`task-${m.id}`))
    })
    // `marks` is a new list every render; `sig` is what it says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, sig, morning])
  return <div ref={ref} className="dm-strip" role="img" aria-label={`${marks.length} done`} />
}

/** Under the date. `ready`: the day's tasks are here. `morning`: its first look today, before noon. */
export function DayMark({ day, marks, ready, morning = false, name }: { day: string; marks: readonly Mark[]; ready: boolean; morning?: boolean; name?: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (ref.current && steppedTo(day)) stepPage(ref.current, day > lastDay!.day)
  }, [day])
  // After every layout effect above has read the old one.
  useEffect(() => {
    lastDay = { day, at: Infinity }
    return () => {
      lastDay = { day, at: performance.now() }
    }
  }, [day])
  const style = themeStyleNow()
  if (style === 'journal') return null
  const hello = morning && `Good morning${name ? `, ${name}` : ''}`
  return (
    <div ref={ref} className="dm">
      {hello && (style === 'glass' ? <Hand key={hello} lines={[hello]} size={22} max={240} play delay={250} pace={52} className="dm-hello" /> : <p className="dm-hello">{hello}</p>)}
      {style === 'bubbly' && (ready ? <DayVine day={day} marks={marks} morning={morning} /> : <div className="dm-strip" />)}
    </div>
  )
}

/** A finished title in ink (Glass): one pen stroke through every line it runs over; `gold` underlines it
 * instead (Top 3 and the Goal). The stroke is drawn when `on` turns true, and is simply there on a load. */
export function Ink({ on, gold, children }: { on: boolean; gold?: boolean; children: ReactNode }) {
  return <span className={`dm-ink${gold ? ' is-gold' : ''}`} data-on={on || undefined}>{children}</span>
}

/** The mark on the Goal's card: its clover, and in Glass, once done, its flower in ink. */
export function GoalMark({ taskId, done, clover }: { taskId: string; done: boolean; clover: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inked = done && themeStyleNow() === 'glass'
  useLayoutEffect(() => {
    if (inked && ref.current && takeGoalTick(taskId) && motionOnNow()) inkGoal(ref.current, document.getElementById(`task-${taskId}`))
  }, [inked, taskId])
  return inked ? <span ref={ref} className="dm-flower" aria-hidden dangerouslySetInnerHTML={{ __html: FLOWER }} /> : clover
}

/** Glass: the line written under a finished Goal. */
export function GoalWords({ done }: { done: boolean }) {
  const [live] = useState(!done) // written only when it is finished in front of you
  if (themeStyleNow() !== 'glass') return null
  return <Collapse open={done}><Hand lines={['The one that mattered today.']} size={21} max={232} play={live} delay={1900} pace={62} className="dm-goal-words" /></Collapse>
}

/** The end of the day, on the evening ritual's last screen: the vine pressed, or a note in ink. */
export const NIGHT_MS = 11_000
export function NightPage({ day, marks, name }: { day: string; marks: readonly Mark[]; name?: string | null }) {
  const part = (o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
  const say = dayWords(marks, part({ weekday: 'long' }))
  const night = `Goodnight${name ? `, ${name}` : ''}.`
  const glass = themeStyleNow() === 'glass'
  const plate = useRef<HTMLDivElement>(null)
  const [headEnd, setHeadEnd] = useState<number | null>(null) // each line waits for the one before it
  const [lineEnd, setLineEnd] = useState<number | null>(null)
  const kinds = marks.map((m) => m.kind)
  const sig = kinds.join()
  useLayoutEffect(() => {
    if (glass || !plate.current) return
    const svg = svgOf(kinds.length ? vineSvg(day, kinds, true) : SEED)
    plate.current.replaceChildren(svg)
    if (!motionOnNow()) return
    if (kinds.length) growVine(svg, kinds.length, 1700, 600)
    else svg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1200, delay: 600, fill: 'backwards' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, sig, glass])
  return (
    <div className="dm-night">
      {!glass && <div ref={plate} className="dm-plate" aria-hidden />}
      <div className="dm-night-date">{part({ weekday: 'long', month: 'long', day: 'numeric' })}</div>
      {glass ? (
        <>
          <Hand lines={[say.head]} size={27} max={300} play delay={700} pace={36} onEnd={setHeadEnd} />
          {headEnd !== null && <Hand lines={[say.line]} size={24} max={300} play delay={headEnd + 200} pace={36} onEnd={setLineEnd} />}
          {lineEnd !== null && <Hand lines={[night]} size={24} max={220} play delay={lineEnd + 300} pace={50} className="dm-sign" />}
        </>
      ) : (
        <>
          <p className="dm-night-head"><bdi dir="auto">{say.head}</bdi></p>
          <p className="dm-night-line"><bdi dir="auto">{say.line}</bdi></p>
          <p className="dm-sign">{night}</p>
        </>
      )}
    </div>
  )
}
