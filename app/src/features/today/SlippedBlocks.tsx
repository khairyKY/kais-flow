import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { BottomSheet } from '../../components/BottomSheet'
import { EmojiText } from '../../components/EmojiText'
import { Float } from '../../components/Float'
import { Button, Checkbox } from '../../components/kit'
import { useHour24 } from '../../lib/clock'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { useAppZone } from '../../lib/appZone'
import { useEscapeStack } from '../../lib/overlayStack'
import type { CalendarEvent, Task } from '../../lib/types'
import { toastUndo } from '../../lib/undo'
import { moveOrResizeEvent } from '../calendar/api'
import { timeRange } from '../calendar/eventTime'
import { useTimeEntries } from '../focus/api'
import { useProjects } from '../projects/api'
import type { DraftMove } from '../rituals/draftReplan'
import { addDaysToKey, loopDayKey, loopDayStartIso, loopNow } from '../rituals/loopDay'
import { cachedSlippedRows, selectedSlippedMoves, slippedKey, slippedOffer, slippedRows, slippedScheduleLine } from './slippedOffer'
import { cachedStarEvents } from './api'
import { legacyGoalId } from './goalStore'
import { dayTop3 } from './top3Order'
import './slippedBlocks.css'

interface Draft {
  rows: DraftMove[]
  excluded: Set<string>
  updated: boolean
  day: string
}

function readRemembered(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === 'string') : []
  } catch { return [] }
}

function blockCount(count: number) {
  return `${count} ${count === 1 ? 'block' : 'blocks'}`
}

export function SlippedBlocks({ tasks, events, ready, visible, now, focusTask, goalId, isMobile, userId }: {
  tasks: Task[]
  events: CalendarEvent[]
  ready: boolean
  visible: boolean
  now: Date
  focusTask: string | null
  goalId?: string
  isMobile: boolean
  userId: string
}) {
  const entries = useTimeEntries()
  const { data: projects } = useProjects()
  const zone = useAppZone()
  const storageKey = `kf-slipped-blocks:${userId}`
  const [remembered, setRemembered] = useState<readonly string[]>(() => readRemembered(storageKey))
  const [draft, setDraft] = useState<Draft | null>(null)
  const applying = useRef(false)
  const readyToDraft = ready && entries.data !== undefined
  const rows = useMemo(() => ready && entries.data !== undefined
    ? slippedRows(events, entries.data, tasks, projects, now, [focusTask, goalId, dayTop3(tasks, legacyGoalId(), cachedStarEvents(), loopNow(now))[0]?.id])
    : [], [ready, events, entries.data, tasks, projects, now, focusTask, goalId])
  const keys = rows.map(({ block }) => slippedKey(block))
  const offer = slippedOffer(rows.filter(({ to }) => to).map(({ block }) => slippedKey(block)), remembered, Date.parse(loopDayStartIso(now)))
  const destinations = rows.flatMap(({ to }) => to ? [zoneDateKey(new Date(to.starts_at), zone)] : [])
  const scheduleLine = slippedScheduleLine(destinations, now, zone)

  useEffect(() => {
    if (!visible || (readyToDraft && !destinations.length)) setDraft(null)
  }, [visible, readyToDraft, destinations.length])
  useEffect(() => {
    if (readyToDraft && offer.remembered !== remembered) setRemembered(offer.remembered)
  }, [readyToDraft, offer.remembered, remembered])
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(remembered)) } catch { /* In-memory dismissal still works. */ }
  }, [storageKey, remembered])

  function remember(keysToKeep: string[]) {
    setRemembered((saved) => [...new Set([...saved, ...keysToKeep])])
  }

  function openDraft() {
    const clock = new Date()
    const current = cachedSlippedRows(clock, zone, focusTask)?.rows
    if (!current?.some(({ to }) => to)) return
    applying.current = false
    setDraft({ rows: current, excluded: new Set(offer.remembered), updated: false, day: zoneDateKey(clock, zone) })
  }

  function toggle(key: string, checked: boolean) {
    setDraft((current) => {
      if (!current) return current
      const excluded = new Set(current.excluded)
      if (checked) excluded.delete(key)
      else excluded.add(key)
      return { ...current, excluded }
    })
  }

  function apply(close: () => void) {
    if (!draft || !visible || !readyToDraft || applying.current) return
    const selected = draft.rows.flatMap((row) => row.to && !draft.excluded.has(slippedKey(row.block)) ? [{ ...row, to: row.to }] : [])
    if (!selected.length) return
    const clock = new Date()
    const latest = cachedSlippedRows(clock, zone, focusTask)
    if (!latest?.rows.some(({ to }) => to) || loopDayKey(clock) !== loopDayKey(now)) return close()
    const { rows: current } = latest
    const moves = selectedSlippedMoves(selected, latest, clock, zone)
    if (moves.length !== selected.length) {
      setDraft({ rows: current, excluded: draft.excluded, updated: true, day: zoneDateKey(clock, zone) })
      return
    }

    applying.current = true
    const undos = moves.map(({ block, to }) => moveOrResizeEvent(block, to.starts_at, to.ends_at))
    const applied = new Set(selected.map(({ block }) => slippedKey(block)))
    const leftOut = new Set(draft.rows.filter(({ block }) => !applied.has(slippedKey(block))).map(({ block }) => slippedKey(block)))
    // A previously dismissed slip can be included when a new slip brings the offer back.
    // Forget it here so Undo brings it back.
    setRemembered((saved) => current.map(({ block }) => slippedKey(block))
      .filter((key) => !applied.has(key) && (leftOut.has(key) || saved.includes(key))))
    close()
    toastUndo(`Moved ${blockCount(moves.length)}`, () => {
      for (const undo of [...undos].reverse()) undo()
    }, { loud: true }) // several blocks moved at once: the computer shows its Undo too
  }

  return (
    <>
      {visible && readyToDraft && offer.show && (
        <section className="slipped-offer" aria-label="Slipped blocks">
          <div>
            <div className="slipped-offer-title">{blockCount(destinations.length)} slipped. Fit {destinations.length === 1 ? 'it' : 'them'} in?</div>
            <div className="slipped-offer-sub">
              {scheduleLine ?? rows.filter(({ to }) => to).map(({ task, block }, i) => (
                  <span key={slippedKey(block)}>{i > 0 && ' · '}<bdi dir="auto"><EmojiText text={task.title} /></bdi></span>
                ))}
            </div>
          </div>
          <div className="slipped-actions">
            <Button type="button" variant="tonal" onClick={openDraft}>Fit {destinations.length === 1 ? 'it' : 'them'} in</Button>
            <Button type="button" variant="ghost" onClick={() => remember(keys)}>Not now</Button>
          </div>
        </section>
      )}
      {visible && draft && <DraftDialog draft={draft} zone={zone} isMobile={isMobile} ready={readyToDraft} onClose={() => setDraft(null)} onToggle={toggle} onApply={apply} />}
    </>
  )
}

function DraftDialog({ draft, zone, isMobile, ready, onClose, onToggle, onApply }: {
  draft: Draft
  zone: string
  isMobile: boolean
  ready: boolean
  onClose: () => void
  onToggle: (key: string, checked: boolean) => void
  onApply: (close: () => void) => void
}) {
  const descId = useId()
  const h24 = useHour24()
  const { rows, day, excluded, updated } = draft
  const tomorrow = addDaysToKey(day, 1)
  const allTomorrow = rows.length > 0 && rows.every(({ to }) => to && zoneDateKey(new Date(to.starts_at), zone) === tomorrow)
  const count = rows.filter(({ block, to }) => to && !excluded.has(slippedKey(block))).length
  const noun = rows.length === 1 ? 'block' : 'blocks'
  const title = allTomorrow ? `Move ${rows.length} slipped ${noun} to Tomorrow` : `Fit ${rows.length} slipped ${noun}`
  function when(to: NonNullable<DraftMove['to']>) {
    const start = new Date(to.starts_at)
    const key = zoneDateKey(start, zone)
    const label = key === day ? 'Today' : key === tomorrow ? 'Tomorrow' : key === addDaysToKey(day, -1) ? 'Yesterday'
      : start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone })
    return `${label} ${timeRange(start, new Date(to.ends_at), zone, h24)}`
  }
  const body = (
    <>
      <p id={descId} className="slipped-draft-sub">Classes and shared events stay put. Nothing moves until you tap Apply.</p>
      <div className="slipped-updated" role="status">{updated && 'Times updated'}</div>
      {rows.length > 0 && (
        <div className="slipped-rows">
          {rows.map(({ task, block, to }) => {
            const key = slippedKey(block)
            const out = excluded.has(key)
            return (
              <div key={key} className={`slipped-row${out ? ' is-out' : ''}`}>
                <Checkbox checked={!!to && !out} disabled={!to} ariaLabel={to ? `Move ${task.title} to ${when(to)}` : `${task.title}: no free slot`} onChange={(checked) => onToggle(key, checked)} />
                <div className="slipped-row-body">
                  <div className="slipped-row-title" dir="auto"><EmojiText text={task.title} /></div>
                  <div className="slipped-row-time">
                    {!to ? (task.due_at ? 'No free time found' : 'No free time in the next two weeks') : out ? 'Left out · stays where it was' : (
                      <>
                        {when(block)} →{' '}
                        <span className={zoneDateKey(new Date(to.starts_at), zone) === tomorrow ? 'is-tomorrow' : undefined}>{when(to)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
  const footer = (close: () => void) => (
    <div className="slipped-foot">
      <span>{count} of {rows.length} selected</span>
      <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
      <Button type="button" disabled={!count || !ready} onClick={() => onApply(close)}>Apply ({count})</Button>
    </div>
  )
  return isMobile ? (
    <BottomSheet title={title} sheetProps={{ 'aria-describedby': descId }} onClose={onClose} footer={footer}>
      {() => body}
    </BottomSheet>
  ) : (
    <DesktopDraft title={title} descId={descId} onClose={onClose} footer={footer(onClose)}>{body}</DesktopDraft>
  )
}

function DesktopDraft({ title, descId, onClose, footer, children }: {
  title: string; descId: string; onClose: () => void; footer: ReactNode; children: ReactNode
}) {
  const titleId = useId()
  const card = useRef<HTMLDivElement>(null)
  useEscapeStack(true, onClose)
  useEffect(() => {
    const previous = document.activeElement
    card.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <Float>
      <div className="kf-overlay-scrim slipped-scrim" onClick={onClose}>
        <div ref={card} className="kf-overlay-card slipped-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descId} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
          <h2 id={titleId}>{title}</h2>
          <div className="slipped-dialog-body">{children}</div>
          {footer}
        </div>
      </div>
    </Float>
  )
}
