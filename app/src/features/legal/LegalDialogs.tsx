import { useEffect, useId, useState, type ReactNode } from 'react'
import { Float } from '../../components/Float'
import { Button } from '../../components/kit'
import { useEscapeStack } from '../../lib/overlayStack'
import { useToastStore } from '../../lib/toastStore'
import { useSignOut } from '../auth/useSignOut'
import { agreeToCurrent, deleteAccount, dismissNote, useOutdated, useUnseenNotes } from './api'
import { ConsentBox, LegalLink, PRIVACY_URL, TERMS_URL } from './LegalLinks'
import { LEGAL_SUMMARY, type LegalDoc } from '../../../../supabase/functions/_shared/legal.ts'
import './legal.css'

// docs/LEGAL.md — the "We've updated our terms" notice and Delete account. Both are cards over the page:
// the notice can't be closed without an answer (agree, or one of the ways out); Delete account asks for
// the word DELETE and offers the export first.

const toast = (message: string) => useToastStore.getState().push({ message })

function Sheet({ labelledBy, onScrim, wide, children }: { labelledBy: string; onScrim?: () => void; wide?: boolean; children: ReactNode }) {
  return (
    <Float>
      <div className="lg-scrim kf-overlay-scrim" onClick={onScrim}>
        <div className={`lg-card kf-overlay-card${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy} onClick={(e) => e.stopPropagation()}>
          {children}
        </div>
      </div>
    </Float>
  )
}

/** Everything as one .json (Settings → Your data → Export your data's first button). Loaded when asked:
 * the notice lives in the app shell. */
async function exportAll(): Promise<void> {
  try {
    const { runExport } = await import('../export/api')
    const { name, result } = await runExport('json')
    if (result !== 'cancelled') toast(`${result === 'shared' ? 'Shared' : 'Saved'} ${name}`)
  } catch (e) {
    toast(`Couldn’t export: ${(e as { message?: string } | null)?.message ?? String(e)}`)
  }
}

// ds-ok: deleting an account is the one delete that can't be Trash + Undo — it asks, by typing
export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [googleIncomplete, setGoogleIncomplete] = useState(false)
  useEscapeStack(true, () => {
    if (!busy) onClose()
  })
  const ready = typed.trim().toUpperCase() === 'DELETE'

  async function remove(skipGoogle = false) {
    setBusy('delete')
    setProblem(null)
    try {
      if (await deleteAccount({ skipGoogle }) === 'google-incomplete') {
        setGoogleIncomplete(true)
        setBusy(null)
        return
      }
      toast('Your account and everything in it are deleted.')
    } catch {
      setProblem(navigator.onLine ? 'That didn’t go through — try again in a minute.' : 'No connection — try again when you’re online.')
      setBusy(null)
    }
  }

  return (
    <Sheet labelledBy={titleId} onScrim={busy ? undefined : onClose}>
      <h2 className="lg-title" id={titleId}>
        Delete your account?
      </h2>
      <p className="lg-body">
        This deletes your account and everything in it — tasks, calendar, journal, people, photos — for good, on every device. It can’t be undone. Export a copy first if you want to keep any of it.
      </p>
      <div className="lg-actions" style={{ justifyContent: 'flex-start' }}>
        <Button
          variant="secondary"
          loading={busy === 'export'}
          disabled={busy !== null}
          onClick={() => {
            setBusy('export')
            void exportAll().finally(() => setBusy(null))
          }}
        >
          Export everything first (.json)
        </Button>
      </div>
      <label className="lg-label">
        Type DELETE to confirm
        <input className="lg-field" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy === 'delete'} />
      </label>
      {googleIncomplete && (
        <>
          <p className="lg-error" role="alert">We couldn’t confirm that Google Calendar was disconnected. Your account is still here. If you delete it now, Google may still list Kai’s Flow as connected, and events it added may stay on your calendar.</p>
          <div className="lg-links">
            <LegalLink href="https://myaccount.google.com/permissions">Manage access in Google</LegalLink>
          </div>
        </>
      )}
      {problem && (
        <p className="lg-error" role="alert">
          {problem}
        </p>
      )}
      <div className="lg-actions">
        <Button variant="secondary" disabled={busy === 'delete'} onClick={onClose}>
          Keep my account
        </Button>
        {googleIncomplete && (
          <Button variant="secondary" disabled={!ready || busy !== null} onClick={() => void remove()}>
            Try again
          </Button>
        )}
        <Button disabled={!ready || busy === 'export'} loading={busy === 'delete'} onClick={() => void remove(googleIncomplete)}>
          {googleIncomplete ? 'Delete anyway' : 'Delete account'}
        </Button>
      </div>
    </Sheet>
  )
}

/** Settings › App & updates › Open-source licences: public/licenses.txt (scripts/licenses.mjs, made at
 * build time), shown as it is. Fetched when opened — it's a few hundred KB and not in the PWA precache. */
export function LicensesDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEscapeStack(true, onClose)
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}licenses.txt`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(setText, () => setFailed(true))
  }, [])
  return (
    <Sheet labelledBy={titleId} onScrim={onClose} wide>
      <h2 className="lg-title" id={titleId}>
        Open-source licences
      </h2>
      {failed ? (
        <p className="lg-error" role="alert">
          {navigator.onLine ? 'Couldn’t load the licences — try again in a minute.' : 'No connection — the licences load when you’re online.'}
        </p>
      ) : (
        <pre className="lg-pre" aria-busy={text === null}>
          {text ?? 'Loading…'}
        </pre>
      )}
      <div className="lg-actions">
        <Button variant="secondary" autoFocus onClick={onClose}>
          Close
        </Button>
      </div>
    </Sheet>
  )
}

const NAMES: Record<LegalDoc, string> = { terms: 'Terms of Use', privacy: 'Privacy Policy' }

/** Shown once a signed-in person's latest agreement is older than the current version (or there is none —
 * accounts from before 0083). Never while that isn't known: offline with nothing cached, it waits. */
export function TermsNoticeHost() {
  const docs = useOutdated()
  const titleId = useId()
  const [deleting, setDeleting] = useState(false)
  // One box per outdated document, the same two as sign-up; I agree waits for every one.
  const [ticked, setTicked] = useState<ReadonlySet<LegalDoc>>(() => new Set())
  const signOutFlow = useSignOut()
  // Esc doesn't close it (nor whatever is under it): it waits for an answer.
  useEscapeStack(!!docs?.length && !deleting, () => undefined)
  if (!docs?.length) return null
  const what = docs.map((d) => NAMES[d]).join(' and ')
  return (
    <>
      <Sheet labelledBy={titleId}>
        <h2 className="lg-title" id={titleId}>
          We’ve updated our {what}
        </h2>
        <p className="lg-body">What changed:</p>
        <ul className="lg-list">
          {LEGAL_SUMMARY.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="lg-links">
          <LegalLink href={TERMS_URL}>Read the Terms of Use</LegalLink>
          <LegalLink href={PRIVACY_URL}>Read the Privacy Policy</LegalLink>
        </div>
        {docs.map((doc) => (
          <ConsentBox
            key={doc}
            doc={doc}
            className="lg-consent"
            checked={ticked.has(doc)}
            onToggle={() =>
              setTicked((t) => {
                const next = new Set(t)
                if (!next.delete(doc)) next.add(doc)
                return next
              })
            }
          />
        ))}
        <div className="lg-actions">
          {/* ds-ok: the one answer that closes it, so it's the one focused */}
          <Button autoFocus disabled={!docs.every((d) => ticked.has(d))} onClick={() => agreeToCurrent(docs)}>
            I agree
          </Button>
        </div>
        <div className="lg-out">
          <button type="button" onClick={() => void exportAll()}>
            Export my data
          </button>
          <button type="button" onClick={() => setDeleting(true)}>
            Delete my account
          </button>
          <button type="button" onClick={signOutFlow.request}>
            Sign out
          </button>
        </div>
      </Sheet>
      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
      {signOutFlow.prompt}
    </>
  )
}

const UPDATED: Record<LegalDoc, string> = { terms: 'Terms of Use updated', privacy: 'Privacy policy updated' }

/** An informational update (legal.ts LEGAL_NOTES): one line saying what changed, a link to read it and Got it.
 * Nothing is asked and nothing blocks; once dismissed, no device of the account shows it again. */
export function LegalNoteHost() {
  const note = useUnseenNotes()?.[0]
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set())
  if (!note || gone.has(note.id)) return null
  const label = UPDATED[note.doc]
  return (
    <div className="lg-note" role="status" aria-label={label}>
      <p className="lg-note-text">
        <strong>{label}.</strong> {note.line} <LegalLink href={note.doc === 'terms' ? TERMS_URL : PRIVACY_URL}>Read it</LegalLink>
      </p>
      <Button
        variant="secondary"
        onClick={() => {
          dismissNote(note)
          setGone((g) => new Set(g).add(note.id))
        }}
      >
        Got it
      </Button>
    </div>
  )
}
