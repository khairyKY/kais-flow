import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { writeRow } from '../../lib/outbox'
import { signOut } from '../auth/AuthProvider'
import { queryClient } from '../../lib/queryClient'
import { useAuth } from '../auth/AuthProvider'
import { CURRENT, noticeDoc, outdated, unseenNotes, type LegalDoc, type LegalNote } from '../../../../supabase/functions/_shared/legal.ts'

// Terms of Use + Privacy Policy (docs/LEGAL.md): where they are, who agreed to which version (0083
// `consents`), and leaving — Delete account. The versions live in supabase/functions/_shared/legal.ts;
// the links and sign-up's metadata in ./LegalLinks (light, for the sign-in page).

export interface Consent {
  id: string
  document: string
  version: string
  accepted_at: string
}

export function useConsents() {
  const signedIn = !!useAuth().session
  return useQuery({
    queryKey: ['consents'],
    // Only once the session is here: a read made before it (a cold start from a kaisflow:// link, Kai
    // 2026-11-16) goes out anonymous, RLS answers "no rows", and that empty answer opened the card.
    enabled: signedIn,
    // Always asked again on mount and on focus, and never kept on disk (queryClient UNPERSISTED roots):
    // another device may have agreed since, and an old copy saying "not agreed" must not open the card
    // (consent-fix 2026-11-06: Kai agreed on the desktop, then three times on the web).
    staleTime: 0,
    queryFn: async () => {
      // No session on the client yet → unknown, not "nothing agreed" (useOutdated stays null on an error).
      if (!(await supabase.auth.getSession()).data.session) throw new Error('consents: no session yet')
      const { data, error } = await supabase.from('consents').select('id, document, version, accepted_at')
      if (error) throw error
      return data as Consent[]
    },
  })
}

/** The documents to agree to; null while that isn't known (loading, offline with nothing cached, an
 * error) — the app never blocks on not knowing. */
export function useOutdated(): LegalDoc[] | null {
  const { data } = useConsents()
  // The mock build (`--mode mock`, the browser harnesses' fake backend) answers every table with no rows,
  // so the notice would cover every page there; it shows only when a harness asks (kf-mock-legal).
  if (import.meta.env.MODE === 'mock' && !mockAsks()) return null
  return data ? outdated(data) : null
}

/** Informational updates (legal.ts LEGAL_NOTES) this account hasn't dismissed and was around for. Null while
 * that isn't known, and while an agreement is owed — one card at a time, the agreement first. */
export function useUnseenNotes(): LegalNote[] | null {
  const { data } = useConsents()
  const createdAt = useAuth().session?.user.created_at
  if (import.meta.env.MODE === 'mock' && !mockAsks()) return null
  if (!data || !createdAt || outdated(data).length) return null
  return unseenNotes(data, createdAt)
}

/** "Got it": one insert-only `consents` row, so every device stops showing it. */
export function dismissNote(note: LegalNote): void {
  writeRow('consents', { id: crypto.randomUUID(), document: noticeDoc(note), version: note.id, accepted_at: new Date().toISOString() })
}

function mockAsks(): boolean {
  try { return localStorage.getItem('kf-mock-legal') === '1' } catch { return false }
}

/** "I agree": one row per document, at its current version. */
export function agreeToCurrent(docs: readonly LegalDoc[]): void {
  const accepted_at = new Date().toISOString()
  // Only what the cache still says is owed: a second tap, or a card that was open while another device agreed.
  const rows = queryClient.getQueryData<Consent[]>(['consents'])
  const owed = rows ? outdated(rows) : docs
  for (const document of docs.filter((d) => owed.includes(d))) writeRow('consents', { id: crypto.randomUUID(), document, version: CURRENT[document], accepted_at })
}

/** Deletes the account, then this device's copy. Ask before proceeding if Google cleanup is unknown. */
export async function deleteAccount({ skipGoogle = false } = {}): Promise<'deleted' | 'google-incomplete'> {
  if (!skipGoogle) {
    try {
      const { data: google, error } = await supabase.from('integrations').select('provider').eq('provider', 'google')
      if (error || !google) return 'google-incomplete'
      if (google.length) {
        const { disconnectGoogle } = await import('../settings/api')
        const result = await disconnectGoogle(true)
        if (!result?.ok || result.revoked !== true || result.mirrorCleared !== true) return 'google-incomplete'
      }
    } catch {
      return 'google-incomplete'
    }
  }
  const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } })
  if (error) throw error
  await signOut({ discardUnsynced: true })
  return 'deleted'
}
