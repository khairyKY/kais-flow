// Menus and sheets open out of the thing that was pressed (Kai's picks 2026-12-24, both styles): a window
// the size of the pressed row or button opens to the panel's own size. In Glass a pen also circles a pressed
// ⋯. Transform and clip only, over the panel's own entrance; opened by a key, or with Effects off, that
// entrance plays as before. Journal never uses this.
import { motionOnNow } from '../../lib/motion'
import { themeStyleNow } from '../../lib/theme'
import { uiZoom } from '../../lib/uiScale'
import { loopSvg } from './draw'

let press: { rect: DOMRect; at: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    const el = e.target instanceof Element ? e.target.closest('button, a, [role="menuitem"], [id^="task-"]') : null
    press = { rect: e.button === 2 || !el ? new DOMRect(e.clientX, e.clientY, 0, 0) : el.getBoundingClientRect(), at: performance.now() }
  }, { capture: true, passive: true })
}

/** Call once the panel stands in its place. Returns what to do when it goes. */
export function growFromPress(panel: HTMLElement | null, ms: number): () => void {
  const nothing = () => {}
  // A long press opens its menu after 400 ms; anything older than a second was not what opened this.
  if (!panel || !press || performance.now() - press.at > 1000 || !motionOnNow() || themeStyleNow() === 'journal') return nothing
  const z = uiZoom()
  const s = { l: press.rect.left / z, t: press.rect.top / z, w: press.rect.width / z, h: press.rect.height / z }
  // Its layout box, not its rect: the panel's own entrance is moving the rect right now.
  let l = 0
  let t = 0
  for (let el: HTMLElement | null = panel; el; el = el.offsetParent as HTMLElement | null) {
    l += el.offsetLeft
    t += el.offsetTop
  }
  const W = panel.offsetWidth
  const H = panel.offsetHeight
  const w = Math.min(s.w, W)
  const h = Math.min(s.h, H)
  const right = Math.abs(l + W - (s.l + s.w)) < Math.abs(l - s.l)
  const below = Math.abs(t + H - (s.t + s.h)) < Math.abs(t - s.t) // the panel hangs above what was pressed
  const dx = right ? s.l + s.w - (l + W) : s.l - l
  const dy = below ? s.t + s.h - (t + H) : s.t - t
  const shut = `inset(${below ? H - h : 0}px ${right ? 0 : W - w}px ${below ? 0 : H - h}px ${right ? W - w : 0}px round 20px)`
  panel.animate([{ transform: `translate(${dx}px, ${dy}px)`, clipPath: shut, opacity: 0.4 }, { opacity: 1, offset: 0.4 }, { transform: 'translate(0, 0)', clipPath: `inset(0 round ${getComputedStyle(panel).borderRadius})`, opacity: 1 }], { duration: ms, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })

  if (themeStyleNow() !== 'glass' || !s.w || s.w > 60 || Math.abs(s.w - s.h) > 20) return nothing
  const loop = document.createElement('div')
  loop.className = 'dm-loop-at'
  loop.innerHTML = loopSvg(48)
  Object.assign(loop.style, { left: `${s.l + s.w / 2 - 24}px`, top: `${s.t + s.h / 2 - 24}px` })
  document.body.append(loop)
  loop.querySelector('path')!.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 360, easing: 'cubic-bezier(0.5, 0, 0.25, 1)' })
  return () => {
    const done = () => loop.remove()
    loop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' }).finished.then(done, done)
  }
}
