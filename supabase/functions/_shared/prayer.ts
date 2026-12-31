const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u20e3]/gu

/** Prayer is never scored, compared or counted (Kai's rule). It goes by the name, so an unusual title can slip through. */
export function isPrayer(name: string): boolean {
  const title = name.replace(EMOJI, '').trim()
  return /^(?:(?:pray\s+)?(?:faj[ae]?r|dhuhr|dhuhur|dhohr|duhr|zuhr|zohr|as[ae]?r|magh?rib|[ie]shaa?|jumu?[’']?a+h?|jumm?a+h?)(?:\s+prayer)?|prayer|salah|salat|(?:صلاة\s+)?(?:الفجر|الظهر|العصر|المغرب|العشاء|الجمعة))$/iu.test(title)
}
