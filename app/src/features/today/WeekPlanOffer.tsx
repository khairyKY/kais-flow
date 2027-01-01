import { useState } from 'react'
import { hashKey } from '@tanstack/react-query'
import { Button } from '../../components/kit'
import { hoursText, weekdayName } from '../../lib/dayPlan'
import { queryClient } from '../../lib/queryClient'
import type { Task } from '../../lib/types'
import { toastUndo } from '../../lib/undo'
import { placeTask } from '../calendar/api'
import { zoneToIso } from '../calendar/eventTime'
import { cachedRitualSeedRows, setSeed } from '../rituals/api'
import { seedUndoOrder, seededTaskIds } from '../rituals/loopDay'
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
  const heading = `${name} is ${weight.grade}`
  const destination = offer.kind !== 'move' ? '' : plan.bars.some((bar) => bar.day === offer.day)
    ? weekdayName(offer.day, 'long')
    : new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${offer.day}T12:00:00Z`))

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
    const undoMove = offer.redates || !time
      ? rescheduleDue(task, time?.starts_at ?? (!offer.redates && task.due_at || zoneToIso(offer.day, '09:00', plan.zone)), !!time, time?.ends_at)
      : placeTask(task, time.starts_at, time.ends_at).undo
    const seedIndex = plan.seeds.findIndex((t) => t.id === task.id)
    if (seedIndex !== -1) setSeed(task, false, new Date(), day)
    const undoDraft = onMove?.(task.id)
    toastUndo(`Moved to ${destination}${!time && wasTimed ? ' · date only, no free time' : ''}`, () => {
      if (!undoMove()) return false
      if (seedIndex !== -1) {
        const stillSeeded = seededTaskIds(cachedRitualSeedRows() ?? [], day)
        const tasks = queryClient.getQueryData<Task[]>(['tasks']) ?? []
        for (const seed of seedUndoOrder(task, plan.seeds.slice(seedIndex + 1), stillSeeded, tasks)) {
          setSeed(seed, true, new Date(), day)
        }
      }
      undoDraft?.()
    })
  }

  return (
    <section className="week-offer" aria-label={heading}>
      <h3>{heading}</h3>
      {offer.kind === 'move' ? <>
        <p><bdi className="week-offer-task">{offer.task.title}</bdi> could go to {destination}, {offer.lightest ? 'the lightest day' : 'a lighter day'}. {name} {hoursText(weight.booked)} h → {hoursText(offer.sourceAfter.booked)} h, {destination} {hoursText(offer.before.booked)} h → {hoursText(offer.weight.booked)} h.</p>
        {!offer.time && offer.wasTimed && <p>It moves as a date only, no free time that day.</p>}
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
