// Every popover leaves with a short fade and shrink (Kai 2026-12-23, "more motion"). Most of them (Select,
// the date / project / label / snooze pickers, the task popover) are simply unmounted when they close, so
// they vanished in one frame. One observer on <body>, where they all portal: when a popover is taken off, a
// still copy goes back where it stood, plays the shared exit and is removed. A mutation callback runs before
// the next paint, so nothing flashes. Popovers that play their own exit (`--out`) are left alone.
// Functional motion (RM2): plays with Effects off (as a fade), a cut under reduced motion.
import { reducedMotionNow } from './motion'

const LEAVES = '.kf-pop:not(.kf-pop--out), .kf-overlay-card:not(.kf-overlay-card--out)'
const SCRIM = '.kf-overlay-scrim:not(.kf-scrim--out)'
const GONE_MS = 200 // past the longest exit: a hidden tab holds animation events back

export function installPopExit(): void {
  if (typeof MutationObserver === 'undefined') return
  // A removed node forgets how far its list was scrolled, so it's noted as it scrolls.
  const tops = new WeakMap<Element, number>()
  document.addEventListener('scroll', (e) => e.target instanceof Element && tops.set(e.target, e.target.scrollTop), { capture: true, passive: true })

  new MutationObserver((records) => {
    if (reducedMotionNow()) return
    for (const r of records)
      for (const n of r.removedNodes) {
        if (!(n instanceof HTMLElement) || n.isConnected || n.dataset.leaving) continue
        // A dialog goes with its scrim. A menu sits in a plain wrapper (ContextMenu), its submenu beside it;
        // a card inside a card goes with the outer one.
        if (n.matches(SCRIM)) leave(n, tops)
        else for (const el of [n, ...n.querySelectorAll<HTMLElement>(LEAVES)]) if (el.matches(LEAVES) && !el.parentElement?.closest(LEAVES)) leave(el, tops)
      }
  }).observe(document.body, { childList: true })
}

function leave(node: HTMLElement, tops: WeakMap<Element, number>) {
  const copy = node.cloneNode(true) as HTMLElement
  const from = [node, ...node.querySelectorAll('*')]
  const to = [copy, ...copy.querySelectorAll('*')]
  from.forEach((el, i) => {
    // What was typed isn't in the markup.
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) (to[i] as HTMLInputElement).value = el.value
    to[i].removeAttribute('id')
  })
  copy.dataset.leaving = '1'
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.style.pointerEvents = 'none'
  document.body.append(copy)
  // Placed by a parent that's gone (not a floating card): it can't stand where it stood.
  if (getComputedStyle(copy).position !== 'fixed') return copy.remove()
  from.forEach((el, i) => {
    const top = tops.get(el)
    if (top) to[i].scrollTop = top
  })
  // The app asks "is a menu or dialog open?" by role, and a copy isn't one. Its look is kept first, since
  // some of it is styled by role.
  const { background, border, borderRadius, boxShadow, padding } = getComputedStyle(copy)
  Object.assign(copy.style, { background, border, borderRadius, boxShadow, padding })
  for (const el of to) {
    el.removeAttribute('role')
    el.removeAttribute('aria-modal')
  }
  for (const el of to) {
    if (el.matches(SCRIM)) el.classList.add('kf-scrim--out')
    else if (el.matches(LEAVES)) el.classList.add(el.classList.contains('kf-pop') ? 'kf-pop--out' : 'kf-overlay-card--out')
  }
  const gone = () => copy.remove()
  copy.addEventListener('animationend', (e) => e.target === copy && gone())
  window.setTimeout(gone, GONE_MS)
}
