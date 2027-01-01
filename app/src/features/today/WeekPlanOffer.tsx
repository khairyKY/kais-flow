import { useState } from 'react'
import { hashKey } from '@tanstack/react-query'
import { Button } from '../../components/kit'
import { examLoadReason, hoursText, weekdayName } from '../../lib/dayPlan'
import { toastUndo } from '../../lib/undo'
import { placeTask } from '../calendar/api'
import { zoneToIso } from '../calendar/eventTime'
import { cachedRitualSeedRows, setSeed } from '../rituals/api'
import { seededTaskIds } from '../rituals/loopDay'
import { cachedTask, rescheduleDue } from '../tasks/api'
import type { WeekPlan } from './useWeekPlan'

export function WeekPlanOffer({ plan, day, onMove }: {
  plan: WeekPlan
  day: string
  onMove?: (id: string) => (() => void) | undefined
}) {
  const [kept, setKept] = useState<{ key: string; minutes: number }>()
  const { offer, weight } = plan
  const key = `kf.week-plan.keep.${plan.userId}.${day}${plan.isDraft ? '.draft' : ''}`
  let remembered = kept?.key === key ? kept.minutes : -1
  try {
    if (!plan.isDraft) remembered = Math.max(remembered, Number(localStorage.getItem(key) ?? -1))
  } catch { /* The offer stays hidden while this view is open. */ }
  if (!offer || (remembered >= 0 && (offer.kind !== 'move' || weight.booked <= remembered))) return null
  const name = weekdayName(day, 'long')
  const destination = offer.kind === 'move' ? weekdayName(offer.day, 'long') : ''
  const exam = examLoadReason(weight)
  const reason = `${hoursText(weight.booked)} h planned${exam ? ` · ${exam}` : ''}.`

  function move() {
    if (offer?.kind !== 'move') return
    const latest = cachedTask(offer.task.id)
    if (!latest || !plan.stillCurrent() || (latest !== offer.task && hashKey([latest]) !== hashKey([offer.task]))) {
      plan.refresh()
      return
    }
    const task = latest
    const { time, wasTimed } = offer
    // Its date and its block move together (tasks/api); then the block takes the offered length.
    const undoDate = offer.redates || !time
      ? rescheduleDue(task, time?.starts_at ?? (!offer.redates && task.due_at || zoneToIso(offer.day, '09:00', plan.zone)), !!time)
      : undefined
    const undoPlace = time ? placeTask(cachedTask(task.id) ?? task, time.starts_at, time.ends_at).undo : undefined
    const seedIndex = plan.seeds.findIndex((t) => t.id === task.id)
    if (seedIndex !== -1) setSeed(task, false, new Date(), day)
    const undoDraft = onMove?.(task.id)
    toastUndo(`Moved to ${destination}${!time && wasTimed ? ' · date only, no free time' : ''}`, () => {
      if (undoPlace?.() === false || undoDate?.() === false) return
      if (seedIndex !== -1) {
        const stillSeeded = new Set(seededTaskIds(cachedRitualSeedRows() ?? [], day))
        setSeed(task, true, new Date(), day)
        for (const seed of plan.seeds.slice(seedIndex + 1)) {
          if (stillSeeded.has(seed.id)) setSeed(seed, true, new Date(), day)
        }
      }
      undoDraft?.()
    })
  }

  return (
    <section className="week-offer" aria-label={`${name} is overloaded`}>
      <h3>{name} is overloaded</h3>
      <p>{reason}</p>
      {offer.kind === 'move' ? <>
        <p><bdi className="week-offer-task">{offer.task.title}</bdi> could go to {destination}, the lightest day. {name} {hoursText(weight.booked)} h → {hoursText(offer.sourceAfter.booked)} h, {destination} {hoursText(offer.before.booked)} h → {hoursText(offer.weight.booked)} h.</p>
        {offer.redates && <p>Its due date moves to {destination} too.</p>}
        {!offer.task.due_at && (!offer.time || !offer.task.scheduled_start) && <p>It gets a date: {destination}.</p>}
        {offer.losesPick && <p>It leaves {name}’s Top 3.</p>}
      </> : <p>{offer.kind === 'fixed' ? 'Everything here is fixed.' : 'No lighter day this week.'}</p>}
      <div className="week-offer-actions">
        {offer.kind === 'move' && <Button type="button" variant="tonal" onClick={move}>Move to {destination}</Button>}
        <Button type="button" variant="secondary" onClick={() => {
          setKept({ key, minutes: weight.booked })
          try { if (!plan.isDraft) localStorage.setItem(key, String(weight.booked)) } catch { /* The local state still applies. */ }
        }}>{offer.kind === 'move' ? 'Keep it' : 'OK'}</Button>
      </div>
    </section>
  )
}
