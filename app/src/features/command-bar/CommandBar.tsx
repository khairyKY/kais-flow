import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useDomains } from '../domains/api'
import { useProjects } from '../projects/api'
import { useAreas } from '../areas/api'
import { useLabels } from '../tasks/labels'
import { EmojiText } from '../../components/EmojiText'
import { formatDuration, priorityColor, priorityFlag } from '../tasks/taskDisplay'
import { repeatLabel } from '../tasks/taskSheetMath'
import { transcribeAudio } from '../capture/api'
import { VOICE_ALLOWANCE_USED_UP, isDailyLimitError, rememberVoiceLimitReached, voiceLimitReachedToday } from '../capture/aiAllowance'
import { appendDictation, micAction, pickMimeType } from '../capture/holdToTalk'
import { VoiceCaptureSheet } from '../capture/VoiceCaptureSheet'
import { PoweredBySotto, SottoPill } from '../capture/SottoPill'
import { SOTTO_DONE_MS } from '../capture/sotto'
import { useAuth } from '../auth/AuthProvider'
import { useCalendarRows } from '../calendar/api'
import { upcomingSlots } from '../calendar/slots'
import { hasStructure, parseCommand } from './parseCommand'
import { captureTyped } from './quickAdd'
import { formatDueChip } from './dueChip'
import { jumpTargets, matchJump, type JumpTarget } from './jump'
import { CAPTURE_INPUT_ID, useCommandBarStore } from './commandBarStore'
import { useEscapeStack, useBodyScrollLock } from '../../lib/overlayStack'
import { useToastStore } from '../../lib/toastStore'
import { linkLabel } from '../../lib/links'
import { BottomSheet, useIsMobile } from '../../components/BottomSheet'
import { Chip, KeyChip, Segmented } from '../../components/kit'
import { Icon } from '../../components/Icon'
import { pickPhotos, usePaperStore } from '../paper/paperStore'
import { imageFiles } from '../paper/image'
import { micBlocked } from '../../lib/platform'
import '../capture/capture.css'

const CHIP_BASE: React.CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-meta)',
  padding: '4px 9px',
  borderRadius: 999,
}

const PRIORITY_NAME: Record<number, string> = { 1: 'Critical', 2: 'High', 3: 'Medium' }

/** The centre button is a plus that also records while held, so the phone sheet's first three opens
 * say what it does: tap to type · hold to talk. Counted per device. */
function takeCaptureHint(): boolean {
  try {
    const seen = Number(localStorage.getItem('kf.captureHint')) || 0
    if (seen >= 3) return false
    localStorage.setItem('kf.captureHint', String(seen + 1))
    return true
  } catch {
    return false // storage blocked: no hint, nothing else changes
  }
}

const toast = (message: string) => useToastStore.getState().push({ message })

// One capture bar, two shapes (Kai 2026-10-07: "the capture button only takes voice for the phone"):
// on a phone it's Paper Capture 11a's capture sheet — kit BottomSheet riding the keyboard, field,
// parse chips, [camera · mic] … [send]; its mic is hold-to-talk's tap twin (the voice sheet). On
// desktop it's the ⌘K overlay, whose mic dictates into the field for review. AppLayout keeps this
// mounted (it renders nothing while closed) so openCapture() can render + focus it inside a tap.
/** K2 — the ⌘K card's height eases 150ms as rows come and go; chips fade up 120ms as they arrive
 * (functional, RM2: they play with Effects off; reduced motion's global rule cuts them). */
const K2_CSS = `
  .kf-cmd-grow { transition: height 150ms var(--ease-standard); overflow: clip; overflow-clip-margin: 4px; } /* ds-ok: K2 the ⌘K card eases its height (cmdk list height) */
  .kf-cmd-chips > * { animation: itemFadeIn 120ms var(--ease-out) backwards; }
`

/** `floating`: the quick-capture popup (features/tray/CapturePopup) — the same bar as the desktop ⌘K card,
 * but the window is the card: no scrim, no corner or shadow of its own, never the phone sheet, and no
 * camera (Paper capture's quick look lives in the main window). */
export function CommandBar({ floating = false }: { floating?: boolean } = {}) {
  const open = useCommandBarStore((s) => s.open)
  const setOpen = useCommandBarStore((s) => s.setOpen)
  const narrow = useIsMobile()
  const mobile = narrow && !floating
  const [text, setText] = useState('')
  const [jumpSelected, setJumpSelected] = useState(false)
  // K2: the ⌘K card's changing part eases to its content's height (measured; the outer box transitions).
  const growRef = useRef<HTMLDivElement>(null)
  const [growH, setGrowH] = useState<number>()
  useLayoutEffect(() => {
    const el = growRef.current
    if (!el) return setGrowH(undefined)
    const ro = new ResizeObserver(() => setGrowH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [open, mobile])
  /** Token words Esc handed back to the title (P7e A10) — read as plain words until the line is gone. */
  const [ignored, setIgnored] = useState<string[]>([])
  /** P7e A11 (Akiflow's ⌘2 "New Event"): what Enter makes of the line — a task (and the Inbox), or an event. */
  const [kind, setKind] = useState<'task' | 'event'>('task')
  const [hint, setHint] = useState(false)
  /** The ⌘K mic's dictation, on Sotto's pill: listening → transcribing → done (the tick) → off. */
  const [dictation, setDictation] = useState<'off' | 'listening' | 'transcribing' | 'done'>('off')
  const take = useRef<{ recorder: MediaRecorder; stream: MediaStream } | null>(null)
  /** The live mic, for the pill's level bars. */
  const [micStream, setMicStream] = useState<MediaStream | null>(null)
  /** Bumped whenever a dictation is stopped or dropped, so a late mic or transcript can't land. */
  const generation = useRef(0)
  /** The voice sheet: the phone mic's talk-instead, or a dictated take that couldn't be transcribed. */
  const [voice, setVoice] = useState<{ recording?: { blob: Blob; seconds: number }; dictated?: boolean } | null>(null)
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { data: domains = [] } = useDomains()
  const { data: projects = [] } = useProjects()
  const { data: areas = [] } = useAreas()
  const { labels } = useLabels()
  const uid = useAuth().session?.user.id
  // Paper capture 11a: pages saved offline wait on this device until they can be read.
  const waiting = usePaperStore((s) => s.waiting)

  useEffect(() => {
    function handlePrefill(e: Event) {
      const customEvent = e as CustomEvent<string>;
      setText(customEvent.detail || '')
    }
    window.addEventListener('prefill-command-bar', handlePrefill)
    return () => window.removeEventListener('prefill-command-bar', handlePrefill)
  }, [])

  // The phone sheet brings its own Esc/Back and scroll lock (kit BottomSheet).
  useBodyScrollLock(open && !mobile)

  // ⌘K lives in AppLayout's hotkey effect (punch 5): keeping a copy here would double-fire —
  // two toggles cancelling to a no-op.

  useEffect(() => {
    if (open) {
      inputRef.current?.focus() // hotkeys and the tray; a tap already focused it (openCapture)
      if (mobile) setHint(takeCaptureHint())
      return
    }
    stopDictation(false)
    // A dismissed phone sheet keeps its half-typed draft (kit Bottom sheet: dismissing never
    // discards); the desktop bar starts fresh each time, as before.
    if (!mobile) setText('')
    if (!mobile) setIgnored([])
    setKind('task')
    setJumpSelected(false)
    // stopDictation only touches refs and setters.
  }, [open, mobile]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => stopDictation(false), []) // eslint-disable-line react-hooks/exhaustive-deps

  // T-4: "10am" means 10:00 in Cairo on any device — the zone every date in the app renders in.
  // `>Code block` (Time Slots, 0073): the Time blocks ahead the line can name, soonest first.
  const { data: rows } = useCalendarRows()
  const slots = useMemo(() => (open && rows ? [...new Set(upcomingSlots(rows).map((s) => s.title))] : []), [open, rows])
  const parsed = useMemo(() => parseCommand(text, domains, projects, { zone: 'cairo', ignore: ignored, slots }), [text, domains, projects, ignored, slots])
  // P7e A10 (Akiflow's Esc): the first Esc hands the last recognised token back to the title — its chip
  // goes, its words stay — and with none left, Esc closes the bar.
  useEscapeStack(open && !mobile, () => {
    const last = parsed.tokens.at(-1)
    if (last) setIgnored((words) => [...words, last])
    else setOpen(false)
  })
  // P7e A9: the jump reaches every project, area and label too, not only the views.
  const jumpView = matchJump(text, jumpTargets(projects, areas, labels.map((l) => l.name)))
  const closeBar = () => setOpen(false)

  function jumpTo(view: JumpTarget) {
    setOpen(false)
    navigate(view.to)
  }

  function submit(close: () => void) {
    const trimmed = text.trim()
    if (!trimmed) return
    // Written at once from the local parse (never waits on the network); then the AI's read fills in
    // whatever the typed tokens left empty, or decides where a plain line belongs (Kai 2026-10-07:
    // "every property is extracted… let the AI understand the intent and decide").
    // Enter is the one capture path (Kai 2026-10-12 cut ⌘↵ "AI capture": the AI fills every typed
    // capture after it lands anyway) — ./quickAdd captureTyped, shared with the tray (P7e A21).
    captureTyped(parsed, trimmed, kind, useCommandBarStore.getState().asTask)
    setText('')
    setIgnored([])
    setKind('task')
    close()
  }

  // ── The mic ──
  function onMic(close: () => void) {
    if (micAction(mobile) === 'voice-sheet') {
      close() // the sheet steps aside (its draft stays); the voice sheet records + files by AI
      setVoice({})
    } else if (dictation === 'listening') stopDictation(true)
    else if (dictation !== 'transcribing') void startDictation()
  }

  async function startDictation() {
    if (voiceLimitReachedToday(uid)) return toast(VOICE_ALLOWANCE_USED_UP)
    const gen = ++generation.current
    setDictation('listening')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      if (gen !== generation.current) return
      setDictation('off')
      return toast(micBlocked())
    }
    if (gen !== generation.current) return stream.getTracks().forEach((t) => t.stop()) // stopped while asking
    const mimeType = pickMimeType()
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    const chunks: Blob[] = []
    const startedAt = Date.now()
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      setMicStream(null)
      void transcribeInto(new Blob(chunks, { type: recorder.mimeType }), Math.round((Date.now() - startedAt) / 1000))
    }
    recorder.start()
    take.current = { recorder, stream }
    setMicStream(stream)
  }

  /** keep = transcribe what was said (the mic toggled off) · otherwise drop it (the bar closed). */
  function stopDictation(keep: boolean) {
    const t = take.current
    take.current = null
    // Dropping it, or nothing recording yet (the browser still asking): a late mic or transcript is stale.
    if (!t || !keep) generation.current += 1
    if (!t) return setDictation('off')
    if (!keep) {
      t.recorder.onstop = null
      t.stream.getTracks().forEach((track) => track.stop())
      setMicStream(null)
      setDictation('off')
    }
    if (t.recorder.state !== 'inactive') t.recorder.stop()
  }

  async function transcribeInto(blob: Blob, seconds: number) {
    const gen = generation.current
    if (!blob.size) {
      setDictation('off')
      return toast("Didn't catch that — try again")
    }
    setDictation('transcribing')
    let heard: string
    try {
      heard = (await transcribeAudio(blob)).trim()
    } catch (err) {
      if (gen !== generation.current) return
      setDictation('off')
      if (await isDailyLimitError(err)) rememberVoiceLimitReached(uid)
      // Never lose a recording (Polish E): the voice sheet keeps it — Try again (the words come back
      // to this field) · Save to Inbox untranscribed · Discard. Offline lands here too.
      return setVoice({ recording: { blob, seconds }, dictated: true })
    }
    if (gen !== generation.current) return
    if (!heard) {
      setDictation('off')
      return toast("Didn't catch that — try again")
    }
    setText((typed) => appendDictation(typed, heard))
    inputRef.current?.focus()
    // Sotto's tick, then the row is the bar's own again (unless a new take started meanwhile).
    setDictation('done')
    window.setTimeout(() => setDictation((d) => (d === 'done' ? 'off' : d)), SOTTO_DONE_MS)
  }

  const matchChip = parsed.projectMatch ?? parsed.domainMatch
  // Same condition `submit()`'s gate uses — this chip promises what Enter will actually do,
  // so a priority/duration-only command (which now creates a task directly) can't still say
  // "→ Inbox (unfiled)" underneath it.
  const unmatched = kind === 'task' && !hasStructure(parsed)
  const asTask = kind === 'task' // priority, labels and notes are a task's: an event leaves them out
  const kindSwitch = (
    <Segmented
      label="Add as"
      value={kind}
      onChange={(k) => {
        setKind(k)
        inputRef.current?.focus()
      }}
      options={[
        { value: 'task', label: 'Task' },
        { value: 'event', label: 'Event' },
      ]}
    />
  )

  const field = (close: () => void, style?: React.CSSProperties) => (
    <input
      ref={inputRef}
      id={CAPTURE_INPUT_ID}
      aria-label="Capture"
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        if (!e.target.value.trim()) setIgnored([])
        setJumpSelected(false)
      }}
      // Paper capture: a pasted photo of notes opens the quick look instead of landing as text.
      onPaste={(e) => {
        if (floating) return
        const files = imageFiles(e.clipboardData.files)
        if (!files.length) return
        e.preventDefault()
        close()
        usePaperStore.getState().addFiles(files)
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && jumpView && !mobile) {
          e.preventDefault()
          setJumpSelected(true)
        } else if (e.key === 'ArrowUp' && jumpSelected) {
          e.preventDefault()
          setJumpSelected(false)
        } else if ((e.metaKey || e.ctrlKey) && (e.key === '1' || e.key === '2')) {
          e.preventDefault() // ⌘1 task · ⌘2 event (P7e A11)
          setKind(e.key === '2' ? 'event' : 'task')
        } else if (e.key === 'Enter' && jumpSelected && jumpView) {
          e.preventDefault()
          jumpTo(jumpView)
        } else if (e.key === 'Enter') {
          submit(close)
        }
      }}
      placeholder={dictation === 'listening' ? 'Listening…' : dictation === 'transcribing' ? 'Transcribing…' : 'Send the quote tomorrow 3pm #shaheen'}
      enterKeyHint="done"
      style={{
        flex: 1,
        minWidth: 0,
        fontFamily: 'var(--font-ui)',
        fontSize: 16,
        color: 'var(--ink-body)',
        background: 'transparent',
        border: 'none',
        outline: 'none',
        ...style,
      }}
    />
  )

  const camera = (close: () => void, size: number) =>
    floating ? null : (
    // Paper capture 11a: the camera beside the mic — a photo of your notes becomes tasks.
    <button
      type="button"
      className="pp-cam"
      aria-label="Scan paper"
      title="Scan paper — a photo of your notes"
      onClick={() => {
        close()
        void pickPhotos('camera')
      }}
    >
      <Icon name="camera" size={size} />
    </button>
    )

  const waitingChip = waiting > 0 && (
    <div className="pp-waiting" style={{ marginBottom: 10 }}>
      <Icon name="offline" size={16} />
      {waiting} {waiting === 1 ? 'page' : 'pages'} waiting · read when online
    </div>
  )

  const voiceSheet = voice && (
    <VoiceCaptureSheet
      recording={voice.recording}
      onText={voice.dictated ? (heard) => setText((typed) => appendDictation(typed, heard)) : undefined}
      onClose={() => setVoice(null)}
    />
  )

  // ── Phone: Paper Capture 11a's capture sheet ──
  if (mobile) {
    return (
      <>
        {open && (
          <BottomSheet
            onClose={closeBar}
            handleGap={8}
            footer={(close) => (
              <div className="kf-capture-tools">
                {camera(close, 24)}
                <button type="button" className="kf-dictate" aria-label="Talk instead" title="Record a voice note" onClick={() => onMic(close)}>
                  <Icon name="mic" size={24} />
                </button>
                <button type="button" className="kf-capture-send kf-press" aria-label="Add" disabled={!text.trim()} onClick={() => submit(close)}>
                  <Icon name="send" size={24} />
                </button>
              </div>
            )}
          >
            {(close) => (
              <div data-capture-sheet>
                {waitingChip}
                {field(close, { width: '100%', minHeight: 'var(--touch-min)' })}
                {text.trim() && (
                  <div className="kf-capture-chips">
                    {kindSwitch}
                    {parsed.dueAt && <Chip tone="date">{formatDueChip(parsed.dueAt, undefined, parsed.dueTimed)}</Chip>}
                    {parsed.recurrence && <Chip tone="date" icon={<Icon name="repeat" size={16} />}>{repeatLabel(parsed.recurrence)}</Chip>}
                    {matchChip && <Chip tone="project">{matchChip}</Chip>}
                    {asTask && parsed.slotMatch && <Chip tone="date" icon={<Icon name="clock" size={16} />}><EmojiText text={parsed.slotMatch} /></Chip>}
                    {parsed.durationMin != null && <Chip tone="duration">{formatDuration(parsed.durationMin)}</Chip>}
                    {asTask && parsed.priority != null && <Chip tone="priority">{PRIORITY_NAME[parsed.priority]}</Chip>}
                    {asTask && parsed.labels.map((l) => (
                      <Chip key={l}>*{l}</Chip>
                    ))}
                    {asTask && parsed.notes && <Chip>{'// Notes'}</Chip>}
                    {asTask && parsed.url && <Chip icon={<Icon name="link" size={16} />}>{linkLabel(parsed.url)}</Chip>}
                    {unmatched && <Chip tone="inbox">→ Inbox</Chip>}
                  </div>
                )}
                {hint && (
                  <div className="kf-capture-hint">
                    <Icon name="mic" size={16} />
                    Tap to type · hold to talk
                  </div>
                )}
              </div>
            )}
          </BottomSheet>
        )}
        {voiceSheet}
      </>
    )
  }

  // ── Desktop: the ⌘K overlay ──
  return (
    <>
      {open && (
        <div
          className="kf-scrim kf-cmd-scrim"
          style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: floating ? 0 : 96 }}
          onClick={floating ? undefined : closeBar}
        >
          {/* X2 Motion 3c — overlay card arrives with the scrim (kf classes, AppLayout shell CSS).
              X3 — translucent parchment via color-mix so the night paper-parchment shows through. */}
          <div
            className="kf-overlay-card"
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: floating ? 'none' : 440,
              margin: floating ? 0 : '0 16px',
              background: floating ? 'var(--paper-parchment)' : 'color-mix(in srgb, var(--paper-parchment) 82%, transparent)',
              backdropFilter: floating ? undefined : 'blur(8px)',
              border: floating ? 'none' : '1px solid var(--line-card)',
              borderRadius: floating ? 0 : 'var(--radius-card)', // Bound Journal D3: a tool's 16px corner; it floats, so it keeps its shadow (D4)
              boxShadow: floating ? 'none' : 'var(--shadow-popover)',
              padding: '16px 18px',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {waitingChip}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--line-dashed)', paddingBottom: 12 }}>
              {/* Capture-type: the mic that was drawn here now dictates — click, talk, click again;
                  the words land in the field to check, then ↵ files them. */}
              <button
                type="button"
                className="kf-dictate"
                aria-label={dictation === 'listening' ? 'Stop dictating' : 'Dictate'}
                aria-pressed={dictation === 'listening'}
                aria-busy={dictation === 'transcribing' || undefined}
                title={dictation === 'listening' ? 'Stop — your words go in the field' : 'Dictate into the field'}
                disabled={dictation === 'transcribing'}
                onClick={() => onMic(closeBar)}
              >
                {dictation === 'transcribing' ? <span className="kf-spinner" aria-hidden="true" /> : <Icon name={dictation === 'listening' ? 'stop' : 'mic'} size={20} />}
              </button>
              {field(closeBar)}
              {camera(closeBar, 22)}
            </div>
            {/* K2: everything that comes and goes as you type sits in one box whose height eases (150ms,
                cmdk's list height), so the card doesn't jump on each key; chips fade up as they arrive. */}
            <style>{K2_CSS}</style>
            <div className="kf-cmd-grow" style={{ height: growH }}>
            <div ref={growRef}>
            {jumpView && (
              <div
                onClick={() => jumpTo(jumpView)}
                onMouseEnter={() => setJumpSelected(true)}
                onMouseLeave={() => setJumpSelected(false)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  marginTop: 10,
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-input)',
                  cursor: 'pointer',
                  background: jumpSelected ? 'color-mix(in srgb, var(--acc-lavender) 22%, transparent)' : 'transparent',
                  border: `1px solid ${jumpSelected ? 'var(--acc-lavender)' : 'var(--line-card)'}`,
                  // K2: the selection moves in ~80ms instead of snapping
                  transition: 'background-color 80ms var(--ease-standard), border-color 80ms var(--ease-standard)', // ds-ok: K2 the Jump selection moves in 80ms
                }}
              >
                <span style={{ ...CHIP_BASE, color: 'var(--acc-lavender-text)', background: 'color-mix(in srgb, var(--acc-lavender) 22%, transparent)' }}>Jump</span>
                <span style={{ fontSize: 'var(--fs-body-s)', color: 'var(--ink-body)' }}>
                  <EmojiText text={jumpView.label} />
                  {jumpView.kind && <span style={{ color: 'var(--ink-faint)' }}> · {jumpView.kind}</span>}
                </span>
                {/* Polish F2b (conductor decision 2026-09-26, J-17): shortcut hints are keycaps. */}
                <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>
                  {jumpSelected ? (
                    <KeyChip text="↵" size="sm" />
                  ) : (
                    <>
                      <KeyChip text="↓" size="sm" /> then <KeyChip text="↵" size="sm" />
                    </>
                  )}
                </span>
              </div>
            )}
            {text.trim() && (
              <div className="kf-cmd-chips" style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 12, flexWrap: 'wrap' }}>
                {parsed.dueAt && (
                  <span style={{ ...CHIP_BASE, color: 'var(--acc-lavender-text)', background: 'color-mix(in srgb, var(--acc-lavender) 22%, transparent)' }}>
                    {formatDueChip(parsed.dueAt, undefined, parsed.dueTimed)}
                  </span>
                )}
                {parsed.recurrence && (
                  <span style={{ ...CHIP_BASE, color: 'var(--acc-lavender-text)', background: 'color-mix(in srgb, var(--acc-lavender) 22%, transparent)' }}>
                    ↻ {repeatLabel(parsed.recurrence)}
                  </span>
                )}
                {parsed.durationMin != null && (
                  <span style={{ ...CHIP_BASE, color: 'var(--acc-sage-text)', background: 'color-mix(in srgb, var(--acc-moss) 20%, transparent)' }}>
                    {formatDuration(parsed.durationMin)}
                  </span>
                )}
                {asTask && parsed.priority != null && (() => {
                  const color = priorityColor(parsed.priority) ?? 'var(--acc-terra)'
                  // High's tint is the contract's literal rgba(201,165,90,0.22); other priorities fall back to a computed tint.
                  const background = parsed.priority === 2 ? 'color-mix(in srgb, var(--acc-gold-warm) 22%, transparent)' : `color-mix(in oklch, ${color} 20%, var(--paper-parchment))`
                  return (
                    <span style={{ ...CHIP_BASE, color, background }}>
                      {priorityFlag(parsed.priority)} {PRIORITY_NAME[parsed.priority]}
                    </span>
                  )
                })()}
                {matchChip && (
                  <span style={{ ...CHIP_BASE, color: 'var(--acc-sage-text)', background: 'color-mix(in srgb, var(--acc-moss) 20%, transparent)' }}>
                    → {matchChip}
                  </span>
                )}
                {asTask && parsed.slotMatch && (
                  <span data-chip="slot" style={{ ...CHIP_BASE, color: 'var(--acc-lavender-text)', background: 'color-mix(in srgb, var(--acc-lavender) 22%, transparent)' }}>
                    In <EmojiText text={parsed.slotMatch} />
                  </span>
                )}
                {asTask && parsed.labels.map((l) => (
                  <span key={l} style={{ ...CHIP_BASE, color: 'var(--ink-muted)', border: '1px solid var(--line-control)' }}>
                    *{l}
                  </span>
                ))}
                {asTask && parsed.notes && <span style={{ ...CHIP_BASE, color: 'var(--ink-muted)', border: '1px solid var(--line-control)' }}>{'// Notes'}</span>}
                {asTask && parsed.url && <span style={{ ...CHIP_BASE, color: 'var(--ink-muted)', border: '1px solid var(--line-control)' }}>↗ {linkLabel(parsed.url)}</span>}
                {unmatched && (
                  <span style={{ ...CHIP_BASE, color: 'var(--acc-gold)', background: 'color-mix(in oklch, var(--acc-gold-warm) 18%, var(--paper-parchment))' }}>
                    → Inbox (unfiled)
                  </span>
                )}
              </div>
            )}

            {/* Polish F2b (J-17): the same key as the `?` overlay's Command bar row (↵ quick add), drawn
                as a keycap instead of "Enter = …" text — Enter is the one capture path (Kai 2026-10-12).
                While dictating, the row is Sotto's pill (tap it to finish, ✕ to drop the take) and what the
                mic is doing, powered by Sotto. */}
            <div aria-live="polite" style={{ marginTop: 12, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: dictation === 'off' ? 6 : 12, fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>
              {dictation !== 'off' ? (
                <>
                  <SottoPill state={dictation} stream={micStream} onFinish={() => stopDictation(true)} onCancel={() => stopDictation(false)} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {dictation === 'listening' ? 'Listening — click stop when you’re done' : dictation === 'transcribing' ? 'Transcribing…' : 'In the field — check it, then ↵'}
                    <PoweredBySotto />
                  </span>
                </>
              ) : (
                <>
                  {kindSwitch}
                  <KeyChip text="↵" size="sm" /> {kind === 'event' ? 'Add event' : 'Quick add'}
                  <KeyChip text="⌘2" size="sm" /> Event
                </>
              )}
            </div>
            </div>
            </div>
          </div>
        </div>
      )}
      {voiceSheet}
    </>
  )
}
