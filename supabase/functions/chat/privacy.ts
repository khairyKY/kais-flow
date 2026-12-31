export interface ChatPrivacy {
  journal: boolean
  people: boolean
}

export function chatPrivacy({ data, error }: {
  data: { chat_journal?: boolean; chat_people?: boolean } | null
  error: unknown
}): ChatPrivacy {
  return { journal: !error && data?.chat_journal === true, people: !error && data?.chat_people === true }
}

export function chatSourceAllowed(type: string, privacy: ChatPrivacy): boolean {
  if (type === 'journal_entry' || type === 'journal') return privacy.journal
  if (type === 'person' || type === 'people' || type === 'interaction') return privacy.people
  return true
}

export function hiddenInboxDestinations(privacy: ChatPrivacy): string[] {
  return [...(privacy.journal ? [] : ['journal']), ...(privacy.people ? [] : ['person'])]
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** Which private sources might have informed this reply. Old replies have no record. */
  personalSources?: ChatPrivacy
}

export function chatHistory(messages: readonly ChatMessage[], privacy: ChatPrivacy) {
  return messages.filter(({ role, personalSources }) =>
    role === 'user' ||
    ((privacy.journal || personalSources?.journal === false) &&
      (privacy.people || personalSources?.people === false)),
  ).map(({ role, content }) => ({ role, content }))
}
