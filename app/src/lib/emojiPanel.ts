// Windows' emoji panel (Win + .) and its search (Kai 2026-12-19). In the Windows app (WebView2) the letters
// typed into the panel's search ALSO arrive in the field as ordinary typing, and when an emoji is picked
// Windows takes back none or only some of them ("cry🥲", "kis💋"). Native fields hold the search as a
// composition and swap it for the emoji; we do the same by hand:
// - the Win key (keydown "Meta" — the "." never reaches the page) snapshots the focused field's text and
//   selection;
// - the next text that arrives without a matching key press (the pick: the panel inserts it, no key was
//   pressed in the page) replaces everything since the snapshot: the field becomes snapshot text + pick;
// - the panel stays open for more picks, so the session restarts from the text after the pick.
// A click, leaving the field, Enter / Tab / Escape / an arrow, or two quiet minutes ends it. Typing done
// with a real key press is never touched, and a browser that does hold the search as a composition gets
// the same result (snapshot + pick).

type Field = HTMLInputElement | HTMLTextAreaElement
interface Session {
  el: Field
  before: string // the text before the selection at the snapshot
  after: string // the text after it
  at: number
}

const TIMEOUT_MS = 120_000
const ENDERS = new Set(['Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'])

function isTextField(t: EventTarget | null): t is Field {
  const el = t as Partial<Field> | null
  if (el?.tagName === 'TEXTAREA') return true
  return el?.tagName === 'INPUT' && ['text', 'search', 'url', 'email', ''].includes(el.type ?? '')
}

function snapshot(el: Field): Session {
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? start
  return { el, before: el.value.slice(0, start), after: el.value.slice(end), at: Date.now() }
}

/** Panel output, not search letters: anything that isn't only letters, digits and spaces. */
export function isPick(data: string): boolean {
  return /[^\p{L}\p{N}\s]/u.test(data)
}

/** The field's new text and caret when `pick` lands in a session. Pure, for the test. */
export function applyPick(s: Pick<Session, 'before' | 'after'>, pick: string): { value: string; caret: number } {
  return { value: s.before + pick + s.after, caret: s.before.length + pick.length }
}

/** React keeps its own copy of a controlled field's value: write through the native setter, then tell it. */
function setFieldValue(el: Field, value: string, caret: number) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value)
  try {
    el.setSelectionRange(caret, caret)
  } catch {
    /* email fields have no selection API: the caret goes to the end, where it was */
  }
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Installs the document listeners once (main window and the tray's capture popup). */
export function installEmojiPanelFix(doc: Document = document): void {
  let session: Session | null = null
  let lastKey: string | null = null // the last printable key pressed in the page, consumed by its text

  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Meta') {
        session = isTextField(e.target) ? snapshot(e.target) : null
        lastKey = null
        return
      }
      if (ENDERS.has(e.key) || e.ctrlKey || e.altKey) session = null
      // A real key has a physical code; Windows' injected text (VK_PACKET, the panel's pick) has none.
      lastKey = e.key.length === 1 && e.code ? e.key : null
    },
    true,
  )
  doc.addEventListener(
    'beforeinput',
    (e) => {
      const s = session
      if (!s || e.target !== s.el) return
      if (Date.now() - s.at > TIMEOUT_MS) return void (session = null)
      const data = e.data
      if (e.inputType !== 'insertText' && e.inputType !== 'insertReplacementText') return
      if (!data) return
      const typed = data === lastKey
      lastKey = null
      // The pick: text no key press made, holding an emoji, kaomoji or symbol. Letters are the search.
      if (typed || !isPick(data)) return
      e.preventDefault()
      const { value, caret } = applyPick(s, data)
      setFieldValue(s.el, value, caret)
      session = snapshot(s.el)
    },
    true,
  )
  const end = () => (session = null)
  doc.addEventListener('mousedown', end, true)
  // The panel taking focus blurs the window, and the field with it, but the field stays the page's active
  // element; only a real move to somewhere else ends the session.
  doc.addEventListener('focusout', (e) => {
    const s = session
    if (s && e.target === s.el) setTimeout(() => { if (session === s && doc.activeElement !== s.el) session = null }, 0)
  }, true)
}
