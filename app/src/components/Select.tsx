import { uiZoom } from '../lib/uiScale'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useEscapeStack } from '../lib/overlayStack'
import { clampSelectLeft, placeSelect, SELECT_TOUCH_ROW_H, type SelectPlacement } from './selectPlacement'
import { captionInset } from './winBarGeometry'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  /** Merged onto the trigger button so a call site keeps its own field styling. */
  style?: CSSProperties
  title?: string
  ariaLabel?: string
  /** Shown when `value` matches no option (rare — most call sites include an empty-value option). */
  placeholder?: string
  /** Focus target for keyboard flows (e.g. Inbox `d` triage focuses the domain trigger). */
  triggerRef?: Ref<HTMLButtonElement>
  /** When the popover is closed, Enter calls this instead of opening — lets Inbox keep "focus, Enter files". */
  onEnterClosed?: () => void
  /** Replaces the trigger's whole contents (selected label + ▾) — for a trigger that keeps its
   * own look, e.g. Tasks' `⇅ Sort · Smart` (J-12). The popover still lists the plain labels. */
  display?: ReactNode
  /** Extra class on the trigger — e.g. `kf-hit` for a 44px coarse-pointer hit area. */
  className?: string
}

/**
 * Themed replacement for a native `<select>`: the popover list is ours, so it takes the app's
 * radius/tokens and has no OS blue-hover artifact (Kai's audit item 3). Portaled to `<body>` so
 * it escapes the transformed (rotated) cards it often lives inside — `position:fixed` inside a
 * `transform`ed ancestor would otherwise anchor to the card, not the viewport.
 */
export function Select({ value, onChange, options, style, title, ariaLabel, placeholder, triggerRef, onEnterClosed, display, className }: SelectProps) {
  const localRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<SelectPlacement | null>(null)
  const [highlight, setHighlight] = useState(0)

  useEscapeStack(open, () => setOpen(false))

  const selected = options.find((o) => o.value === value)
  const label = selected ? selected.label : placeholder ?? ''

  function setTriggerNode(node: HTMLButtonElement | null) {
    localRef.current = node
    if (typeof triggerRef === 'function') triggerRef(node)
    else if (triggerRef) (triggerRef as { current: HTMLButtonElement | null }).current = node
  }

  function openMenu() {
    const z = uiZoom() // visual->layout px; see uiZoom()
    const el = localRef.current
    if (!el) return
    const b = el.getBoundingClientRect()
    // polish-f1: everything in layout px (the viewport too — innerWidth is visual), clamped to
    // the screen, with 44px rows under a finger (selectPlacement.ts).
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
    setPos(
      placeSelect(
        { left: b.left / z, top: b.top / z, bottom: b.bottom / z, width: b.width / z },
        { width: window.innerWidth / z, height: window.innerHeight / z, top: captionInset() },
        options.length,
        coarse,
      ),
    )
    setHighlight(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }

  // The popover's real width is only known once it renders (labels can widen it past the
  // trigger, up to maxWidth) — shift it back inside the right edge before paint if it spills.
  // offsetWidth is layout px and ignores the entry animation's scale(0.98); a rect would not.
  useLayoutEffect(() => {
    if (!open || !pos || !panelRef.current) return
    const left = clampSelectLeft(pos.left, panelRef.current.offsetWidth, window.innerWidth / uiZoom())
    if (left !== pos.left) setPos({ ...pos, left })
  }, [open, pos])

  function step(dir: 1 | -1) {
    setHighlight((h) => {
      let i = h
      for (let n = 0; n < options.length; n++) {
        i = (i + dir + options.length) % options.length
        if (!options[i].disabled) return i
      }
      return h
    })
  }

  function commit(i: number) {
    const opt = options[i]
    if (!opt || opt.disabled) return
    onChange(opt.value)
    setOpen(false)
    localRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const t = e.target as Node
      if (localRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function onKeyDown(e: React.KeyboardEvent) {
    // stopPropagation on keys we own so a parent list's roving-focus handler (useListKeys, which
    // listens on `window` and doesn't treat a <button> as a typing target) doesn't act on them too.
    if (!open) {
      if (e.key === 'Enter' && onEnterClosed) { e.preventDefault(); e.stopPropagation(); onEnterClosed(); return }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); e.stopPropagation()
        openMenu()
      }
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); step(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); step(-1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); commit(highlight) }
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        ref={setTriggerNode}
        className={className}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          textAlign: 'left',
          whiteSpace: 'nowrap',
          cursor: 'pointer',
          fontFamily: 'var(--font-ui)',
          background: 'var(--bg-input)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-input)',
          color: 'var(--text-primary)',
          ...style,
        }}
      >
        {display ?? (
          <>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
            <span aria-hidden="true" style={{ fontSize: '0.8em', color: 'var(--text-tertiary)', lineHeight: 1 }}>▾</span>
          </>
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            className="kf-overlay-card"
            style={{
              position: 'fixed',
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              minWidth: pos.minWidth,
              maxWidth: pos.maxWidth,
              maxHeight: pos.maxHeight,
              overflowY: 'auto',
              zIndex: 1000,
              background: 'var(--paper-parchment)',
              border: '1px solid var(--line-card)',
              boxShadow: 'var(--shadow-popover)',
              borderRadius: 'var(--radius-card)',
              padding: 6,
            }}
          >
            {options.map((o, i) => {
              const isSel = o.value === value
              const isHi = i === highlight && !o.disabled
              return (
                <div
                  key={o.value || `opt-${i}`}
                  role="option"
                  aria-selected={isSel}
                  aria-disabled={o.disabled}
                  onMouseEnter={() => { if (!o.disabled) setHighlight(i) }}
                  onMouseDown={(e) => { e.preventDefault(); commit(i) }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 11,
                    boxSizing: 'border-box',
                    minHeight: pos.touch ? SELECT_TOUCH_ROW_H : undefined,
                    borderRadius: 'var(--radius-input)',
                    padding: '7px 10px',
                    fontFamily: 'var(--font-ui)',
                    fontSize: 13,
                    color: o.disabled ? 'var(--ink-faint)' : 'var(--ink-body)',
                    opacity: o.disabled ? 0.5 : 1,
                    cursor: o.disabled ? 'default' : 'pointer',
                    background: isSel ? 'var(--paper-bone)' : isHi ? 'var(--paper-bone)' : 'none',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.label}</span>
                  {isSel && (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ flex: 'none' }}>
                      <path d="M4 12.5l5 5L20 6" stroke="var(--acc-terra)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
