import type { DayWeight } from '../lib/dayWeight'
import { guessedText, hoursText, weekdayName } from '../lib/dayPlan'
import { useMotionEnabled } from '../lib/motion'
import './weekBars.css'

const gradeWord = { manageable: 'Manageable', heavy: 'Heavy', overloaded: 'Overloaded' }

export function PlannedHours({ weight }: { weight: DayWeight }) {
  return <div className="week-planned" aria-live="polite">
    {hoursText(weight.booked)} h planned · <strong data-grade={weight.grade}>{gradeWord[weight.grade]}</strong>
    {weight.guessed > 0 && <> · {guessedText(weight.guessed)}</>}
  </div>
}

export function WeekBars({ bars, selected, onSelect, locale }: {
  bars: readonly { day: string; weight: DayWeight }[]
  selected: string
  onSelect?: (day: string) => void
  locale?: string
}) {
  const motion = useMotionEnabled()
  const language = locale ?? (typeof document === 'undefined' ? 'en' : document.documentElement.lang || 'en')
  return (
    <div className="week-bars" data-animate={motion || undefined} role="group" aria-label="Planned hours for seven days">
      {bars.map(({ day, weight }) => {
        const hours = hoursText(weight.booked)
        const name = `${weekdayName(day, 'long', language)}, ${hours} ${hours === '1' ? 'hour' : 'hours'}, ${weight.grade}${weight.reasons.examToday ? ', exam' : ''}`
        const props = { className: 'week-bar', 'data-grade': weight.grade, 'aria-current': day === selected ? 'date' as const : undefined, 'aria-label': name, title: name }
        const content = <>
          <span className="week-bar-track" aria-hidden="true">
            <span className="week-bar-fill" style={{ transform: `scaleY(${Math.max(0, Math.min(1, weight.booked / 720))})` }} />
            {weight.reasons.examToday && <span className="week-bar-exam">Exam</span>}
          </span>
          <bdi className="week-bar-day" aria-hidden="true">{weekdayName(day, 'short', language)}</bdi>
          <strong aria-hidden="true">{hours}</strong>
        </>
        return onSelect
          ? <button key={day} type="button" {...props} onClick={() => onSelect(day)}>{content}</button>
          : <div key={day} role="img" {...props}>{content}</div>
      })}
    </div>
  )
}
