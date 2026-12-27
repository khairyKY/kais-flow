import type { ViewCell } from './ViewOptionsPopover'
import type { CalViewKind } from './weekFit'

const fixedViews = { day: '1', week: 'W', month: 'M' } as const

export function calendarDayCount(stored: number | null | undefined): number {
  return Math.min(6, Math.max(2, Math.round(stored ?? 3)))
}

export function headerViewLabel(shownDays: number): string {
  return `${shownDays} ${shownDays === 1 ? 'day' : 'days'}`
}

export function pickHeaderView(
  view: CalViewKind,
  responsive: boolean,
  shownDays: number,
  dayCount: number,
  disableResponsive: () => void,
  pickView: (cell: ViewCell) => void,
) {
  if (responsive) disableResponsive()
  if (view !== 'ndays') {
    pickView(fixedViews[view])
  } else if (responsive && (shownDays === 1 || shownDays === 7)) {
    // The popover represents the endpoints of the fitted range as Day and Week.
    pickView(shownDays === 1 ? '1' : 'W')
  } else {
    pickView(String(responsive ? shownDays : dayCount) as ViewCell)
  }
}
