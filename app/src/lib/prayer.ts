import { splitEmojiSegments } from '../components/emojiSegments'

/** Prayer is never scored, compared or counted (Kai's rule). It goes by the name, so an unusual title can slip through. */
export function isPrayer(name: string): boolean {
  const title = splitEmojiSegments(name).map((segment) => segment.type === 'text' ? segment.value : '').join('').trim()
  return /^(?:(?:pray\s+)?(?:fajr|dhuhr|zuhr|asr|maghrib|isha)(?:\s+prayer)?|prayer|salah|salat|(?:صلاة\s+)?(?:الفجر|الظهر|العصر|المغرب|العشاء))$/iu.test(title)
}
