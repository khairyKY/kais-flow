import { splitEmojiSegments } from '../components/emojiSegments'

/** Prayer is never scored, compared or counted (Kai's rule). It goes by the name, so an unusual title can slip through. */
export function isPrayer(name: string): boolean {
  const title = splitEmojiSegments(name).map((segment) => segment.type === 'text' ? segment.value : '').join('').trim()
  return /^(?:(?:pray\s+)?(?:faj[ae]?r|dhuhr|dhuhur|dhohr|duhr|zuhr|zohr|as[ae]?r|magh?rib|[ie]shaa?|jumu?[’']?a+h?|jumm?a+h?)(?:\s+prayer)?|prayer|salah|salat|(?:صلاة\s+)?(?:الفجر|الظهر|العصر|المغرب|العشاء|الجمعة))$/iu.test(title)
}
