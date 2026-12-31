import { useId, type ReactNode } from 'react'
import { Checkbox } from '../../components/kit'
import { openExternal } from '../../lib/platform'
import { RELEASE_NOTES_URL } from '../../lib/whatsNew'
import type { LegalDoc } from '../../../../supabase/functions/_shared/legal.ts'

// The policies live on the site (site/src/pages/info.mjs); kept light, the sign-in page imports this.

/** The site's pages (the address site/build.mjs defaults SITE_URL to, as What's new uses). */
export const PRIVACY_URL = new URL('/privacy/', RELEASE_NOTES_URL).href
export const TERMS_URL = new URL('/terms/', RELEASE_NOTES_URL).href

/** A policy link: a new tab on the web, the system browser in the Windows and Android apps. */
export function LegalLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation() // inside sign-up's "I agree…" line, a link isn't a tick
        void openExternal(href)
      }}
    >
      {children}
    </a>
  )
}

/** Terms and privacy boxes are also used in the update notice. Sensitive storage is asked at sign-up. */
export function ConsentBox({ doc, checked, onToggle, className }: { doc: LegalDoc | 'sensitive'; checked: boolean; onToggle: () => void; className: string }) {
  const id = useId()
  return (
    // The box's own click bubbles up here, so the line is one target: a tap anywhere on it ticks
    // (keyboard: Space on the box); its link opens the page instead (LegalLink stops it).
    <div className={className} onClick={onToggle}>
      <Checkbox checked={checked} size={20} labelledBy={id} />
      <span id={id}>
        {doc === 'terms' ? (
          <>
            I agree to the <LegalLink href={TERMS_URL}>Terms of Use</LegalLink>. I’m 16 or older.
          </>
        ) : doc === 'privacy' ? (
          <>
            I agree to the <LegalLink href={PRIVACY_URL}>Privacy Policy</LegalLink> and explicitly consent to my data being kept in the EU and partly handled in the US.
          </>
        ) : (
          'I agree that sensitive things I choose to write here, like health, faith or mood, are kept so the app can work for me.'
        )}
      </span>
    </div>
  )
}

/** "Privacy · Terms", small, under the sign-in and sign-up forms. */
export function LegalFooter() {
  return (
    <nav className="fr-legal" aria-label="Policies">
      <LegalLink href={PRIVACY_URL}>Privacy Policy</LegalLink>
      <span aria-hidden="true">·</span>
      <LegalLink href={TERMS_URL}>Terms of Use</LegalLink>
    </nav>
  )
}
