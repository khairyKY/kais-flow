import { useEffect, useState } from 'react'
import { hashKey } from '@tanstack/react-query'
import { Button } from '../../components/kit'
import { hoursText, weekdayName } from '../../lib/dayPlan'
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
  const key = `kf.week-plan.keep.${plan.userId}.${day}`
  let remembered = kept?.key === key ? kept.minutes : -1
  try {
    remembered = Math.max(remembered, Number(localStorage.getItem(key) ?? -1))
  } catch { /* The offer stays hidden while this view is open. */ }
  useEffect(() => {
    if (remembered < 0 || weight.booked <= remembered) return
    setKept((current) => current?.key === key ? undefined : current)
    try { localStorage.removeItem(key) } catch { /* The local state still applies. */ }
  }, [key, remembered, weight.booked])
  if (!offer || weight.booked <= remembered) return null
  const name = weekdayName(day, 'long')
  const destination = offer.kind === 'move' ? weekdayName(offer.day, 'long') : ''
  const reason = `${hoursText(weight.booked)} h planned${weight.reasons.examTomorrow ? ", and there's an exam the next day" : ''}.`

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
    const undo = () => { undoPlace?.(); undoDate?.() }
    const seedIndex = plan.seeds.findIndex((t) => t.id === task.id)
    if (seedIndex !== -1) setSeed(task, false, new Date(), day)
    const undoDraft = onMove?.(task.id)
    toastUndo(`Moved to ${destination}${!time && wasTimed ? ' · date only, no free time' : ''}`, () => {
      undo()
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
        <p><bdi className="week-offer-task">{offer.task.title}</bdi> could go to {destination}, which has the most room: it would be {hoursText(offer.weight.booked)} h.</p>
        {offer.redates && <p>Its due date moves to {destination} too.</p>}
      </> : <p>{offer.kind === 'fixed' ? 'Everything here is fixed.' : 'No lighter day this week.'}</p>}
      <div className="week-offer-actions">
        {offer.kind === 'move' && <Button type="button" variant="tonal" onClick={move}>Move to {destination}</Button>}
        <Button type="button" variant="secondary" onClick={() => {
          setKept({ key, minutes: weight.booked })
          try { localStorage.setItem(key, String(weight.booked)) } catch { /* The local state still applies. */ }
        }}>Keep it</Button>
      </div>
    </section>
  )
}
