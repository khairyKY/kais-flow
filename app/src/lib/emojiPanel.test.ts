import { describe, expect, it } from 'vitest'
import { applyPick, installEmojiPanelFix, isPick } from './emojiPanel'

// What the Windows app's page sees (live WebView2, 2026-12-19): Meta keydown, then each search letter as a
// keydown + insertText, then the pick as an insertText no key made. Node has no DOM: a field and a document
// stand-in, events dispatched on the document with the field as their target.
class FakeField extends EventTarget {
  tagName = 'INPUT'
  type = 'text'
  #v = ''
  selectionStart = 0
  selectionEnd = 0
  get value() { return this.#v }
  set value(v: string) { this.#v = v }
  setSelectionRange(a: number, b: number) { this.selectionStart = a; this.selectionEnd = b }
}
const doc = new EventTarget() as EventTarget & { activeElement: unknown }
installEmojiPanelFix(doc as unknown as Document)

function field(value: string) {
  const el = new FakeField()
  el.value = value
  el.setSelectionRange(value.length, value.length)
  doc.activeElement = el
  return el
}
function fire(el: FakeField, type: string, props: Record<string, unknown>) {
  const ev = new Event(type, { cancelable: true })
  Object.assign(ev, props)
  Object.defineProperty(ev, 'target', { value: el })
  return doc.dispatchEvent(ev)
}
const key = (el: FakeField, k: string, code = 'Key' + k.toUpperCase()) => fire(el, 'keydown', { key: k, code, ctrlKey: false, altKey: false })
function text(el: FakeField, data: string) {
  if (!fire(el, 'beforeinput', { inputType: 'insertText', data })) return
  const at = el.selectionStart
  el.value = el.value.slice(0, at) + data + el.value.slice(el.selectionEnd)
  el.setSelectionRange(at + data.length, at + data.length)
}
const typeKey = (el: FakeField, k: string) => (key(el, k), text(el, k))

describe('emoji panel search (Win + .)', () => {
  it('the pick replaces the search letters ("Buy smile😄" → "Buy 😄")', () => {
    const el = field('Buy ')
    key(el, 'Meta')
    for (const c of 'smile') typeKey(el, c)
    text(el, '😄')
    expect(el.value).toBe('Buy 😄')
    expect(el.selectionStart).toBe('Buy 😄'.length)
  })

  it('Windows taking back one letter first ("kis💋") still ends as the pick alone', () => {
    const el = field('')
    key(el, 'Meta')
    for (const c of 'kiss') typeKey(el, c)
    el.value = 'kis'
    el.setSelectionRange(3, 3)
    text(el, '💋')
    expect(el.value).toBe('💋')
  })

  it('keeps text after the caret, and a second pick from the same panel replaces its own search', () => {
    const el = field('a  b')
    el.setSelectionRange(2, 2)
    key(el, 'Meta')
    for (const c of 'cry') typeKey(el, c)
    text(el, '🥲')
    for (const c of 'cat') typeKey(el, c)
    text(el, '🐱')
    expect(el.value).toBe('a 🥲🐱 b')
  })

  it('leaves ordinary typing alone: no Win key, or a typed symbol', () => {
    const el = field('')
    for (const c of 'hi!') typeKey(el, c)
    text(el, '😄')
    expect(el.value).toBe('hi!😄')
    const el2 = field('')
    key(el2, 'Meta')
    for (const c of 'a.b') typeKey(el2, c)
    expect(el2.value).toBe('a.b')
  })

  it('a pick Windows sends as a key press with no physical key (VK_PACKET) is still the pick', () => {
    const el = field('Buy ')
    key(el, 'Meta')
    for (const c of 'smile') typeKey(el, c)
    key(el, '😄', '')
    text(el, '😄')
    expect(el.value).toBe('Buy 😄')
  })

  it('Enter ends the session', () => {
    const el = field('x ')
    key(el, 'Meta')
    typeKey(el, 'y')
    key(el, 'Enter')
    text(el, '😄')
    expect(el.value).toBe('x y😄')
  })

  it('tells picks from search letters', () => {
    expect(isPick('😄')).toBe(true)
    expect(isPick('(╯°□°)╯')).toBe(true)
    expect(isPick('€')).toBe(true)
    expect(isPick('s')).toBe(false)
    expect(isPick('ق')).toBe(false)
    expect(applyPick({ before: 'a', after: 'b' }, '🙂')).toEqual({ value: 'a🙂b', caret: 3 })
  })
})
