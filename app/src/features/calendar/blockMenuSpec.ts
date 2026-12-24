// The block detail (design-export/Calendar.dc.html §5 "Block detail — a menu, not a form") — one list,
// one order, for the desktop popover (./BlockMenu) and the phone event sheet (./PhoneSheets BlockSheet).
// Pure, so the order is tested. Every row commits on selection; there is no Save.

import { appZone } from '../../lib/appZone'
import { clockRange, clockText } from '../../lib/clock'
import type { CalendarEvent, Task } from '../../lib/types'
import { durationLabel, fromMin } from '../../components/pickerMath'
import { REPEAT_LABELS } from '../tasks/taskMenuSpec'
import { repeatLabel as ruleWords } from '../tasks/taskSheetMath'
import { isMultiDaySpan } from './daySpans'
import { eventSpan } from './phoneGridMath'
import { rangeOf, spansDays } from './rangeEdit'
import { sharedLine, sharedState } from '../sharing/sharedPure'

export type BlockMenuKey = 'date' | 'time' | 'length' | 'project' | 'repeat' | 'remind' | 'complete' | 'open' | 'replan' | 'link' | 'more' | 'duplicate' | 'ai' | 'copylink' | 'unschedule' | 'delete' | 'google' | 'details' | 'focus' | 'join' | 'gopen' | 'ends' | 'allday' | 'private' | 'shared' | 'accept' | 'decline' | 'removemine' | 'deleteboth'

/** cal-clicks (Kai 2026-10-26, Akiflow / Google Calendar): a click opens a block's DETAILS (when, project,
 * repeat, remind…); a right-click opens MENU B (the swatch tray, Duplicate, Work with AI ›, Copy link, Delete). */
export type BlockMenuMode = 'details' | 'menu'

export interface BlockMenuEntry {
  key: BlockMenuKey
  label: string
  /** The value on the right: the length ("2h"), the Duplicate / Unschedule / Delete key (⌃D, ⌫). */
  hint?: string
  /** Opens a submenu / picker. */
  sub?: boolean
  /** Nothing set yet ("No project", "Does not repeat") — drawn quiet. */
  unset?: boolean
  /** Starts a group: a dashed hairline above. */
  divider?: boolean
  /** "From task" + the task's title, quiet, above the row (5a). */
  caption?: { label: string; text: string }
  destructive?: boolean
  /** A switch row (All day): drawn ticked when on. */
  on?: boolean
}

export interface BlockMenuContext {
  /** The task behind a task block, when it's loaded. */
  task?: Pick<Task, 'title' | 'status' | 'private'> | null
  projectName?: string | null
  /** A task block that ran out unfinished: Replan… (the grid's own "Overdue · Replan" link). */
  missed?: boolean
  now?: Date
  /** Which list: the details a click opens (default) or menu B a right-click opens. */
  mode?: BlockMenuMode
  /** The phone sheet can lift this block in the hours grid. */
  phoneGrid?: boolean
  /** A shared event (migration 0101): the other person's name, for the line that says where it stands. */
  sharedName?: string
}

/** The popover's width: menu B's 272 (cal-blocks — the swatch tray's 8 columns fit; §5 drew 238). */
export const BLOCK_MENU_WIDTH = 272

/** Where the popover goes for a block's rect: beside it on the right, else on the left, top-aligned
 * (screen px, as ContextMenu takes them; `zoom` = lib/uiScale uiZoom()). */
export function besideBlock(r: Pick<DOMRect, 'left' | 'right' | 'top'>, viewportWidth: number, zoom = 1): { x: number; y: number } {
  const w = BLOCK_MENU_WIDTH * zoom
  const gap = 8 * zoom
  const x = r.right + gap + w <= viewportWidth ? r.right + gap : Math.max(gap, r.left - gap - w)
  return { x, y: r.top }
}

/** QuickCreate's titles for a block saved without one. */
const DEFAULT_TITLES = ['New event', 'Time block']

/** 5c: a block just made and never named — its title row shows "Add title", its last row Discard. */
export function isUntitled(e: Pick<CalendarEvent, 'title' | 'created_at'>, now: Date = new Date()): boolean {
  const fresh = now.getTime() - Date.parse(e.created_at) < 10 * 60_000
  return fresh && (!e.title.trim() || DEFAULT_TITLES.includes(e.title))
}

/** A Google event (google-sync, B1): Google is its truth. Shown read-only, unless it's ours to change (gcal-events —
 * ./gcal gcalEditable: the grant can write and it's on a calendar we own), when its title and time edit in place and the
 * change goes to Google. */
export const isSynced = (e: Pick<CalendarEvent, 'source'>): boolean => e.source === 'gcal' || e.source === 'ics' // ics-subscribe: a subscribed link's event is read-only the same way

export const isRepeatingBlock = (e: Pick<CalendarEvent, 'recurrence_rule' | 'seriesId'> & { external_ref?: { master?: string } | null }): boolean => !!(e.seriesId || e.recurrence_rule || e.external_ref?.master)

/** The Duplicate row of a Google event: the copy is an event of our own, which Google never sees. */
export const DUPLICATE_AS_MINE = 'Duplicate as my event'

/** A Google event's own rows: Join (when Google gave a link) and Open in Google Calendar. */
function googleRows(e: CalendarEvent): BlockMenuEntry[] {
  return [
    ...(typeof e.external_ref?.url === 'string' ? [{ key: 'join' as const, label: 'Join meeting' }] : []),
    ...(e.source === 'gcal' ? [{ key: 'gopen' as const, label: 'Open in Google Calendar' }] : []),
  ]
}

/** "Wed, Jul 29" — an all-day block's date is in no zone. */
export function blockDate(e: Pick<CalendarEvent, 'starts_at' | 'all_day'>): string {
  return new Date(e.starts_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: e.all_day ? 'UTC' : appZone() })
}

/** F7: a timed event that ends on another date than it starts (a night, a conference): its times are Starts / Ends'
 * own — the Time row's start-and-length can't say them. */
export const crossesDays = (e: Pick<CalendarEvent, 'starts_at' | 'ends_at' | 'all_day'>): boolean => !e.all_day && spansDays(rangeOf(e))

export function canResizePhoneSpan(e: CalendarEvent): boolean {
  return !e.all_day && !crossesDays(e) && !isMultiDaySpan(e, appZone())
}

/** "Wed, Jul 29" for a date key. */
const keyDate = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** The Ends row: the last day, and for a timed event the time — "Thu, Jul 9" · "Wed, Jul 8 · 5:00 PM". */
export function endsLabel(e: Pick<CalendarEvent, 'starts_at' | 'ends_at' | 'all_day'>): string {
  const r = rangeOf(e)
  return r.all_day ? keyDate(r.endDay) : `${keyDate(r.endDay)} · ${clockText(r.endTime)}`
}

/** The Starts row: its date — with the time for an event whose times the Time row doesn't hold (crossesDays). */
export function startsLabel(e: Pick<CalendarEvent, 'starts_at' | 'ends_at' | 'all_day'>): string {
  return crossesDays(e) ? `${blockDate(e)} · ${clockText(rangeOf(e).startTime)}` : blockDate(e)
}

/** The Repeat row: "Repeats weekly" for the presets, the rule in words for a custom one ("Every
 * weekday", "Every month on the 2nd Tuesday") — the task sheet's words (tasks/taskSheetMath). */
export function repeatLabel(rule: string | null | undefined): string {
  if (!rule) return 'Does not repeat'
  return REPEAT_LABELS[rule] ? `Repeats ${REPEAT_LABELS[rule].toLowerCase()}` : ruleWords(rule)
}

/** A repeat in the words a sentence takes: "weekly", "every weekday" (repeat B's name, below). */
export function repeatWords(rule: string): string {
  return (REPEAT_LABELS[rule] ?? ruleWords(rule)).toLowerCase()
}

/** Repeat B (cal-blocks): a repeating task's box, named for a screen reader — "Complete this occurrence (repeats weekly)". */
export const repeatCheckName = (done: boolean, rule: string): string => `${done ? 'Reopen' : 'Complete'} this occurrence (repeats ${repeatWords(rule)})`

/** Work with AI › (Menu B): each row opens the chat with a request about this block typed in, not sent — the chat
 * acts through its tools with a confirm card (ai-chat). The block named by its title and when it is. */
export function aiPrompts(e: CalendarEvent, isTask: boolean): { label: string; text: string }[] {
  const span = eventSpan(e)
  const when = e.all_day ? blockDate(e) : `${blockDate(e)}, ${clockRange(fromMin(span.start), span.end >= 1440 ? '24:00' : fromMin(span.end))}`
  const it = `"${e.title.trim() || 'this block'}" (${when})`
  return [
    ...(isTask ? [{ label: 'Break into subtasks', text: `Break ${it} into subtasks.` }] : []),
    { label: 'Find a better time', text: `Find a better time for ${it} this week.` },
    { label: 'Reschedule…', text: `Reschedule ${it} to ` },
    { label: 'Summarise', text: `Summarise ${it}: what it is and what I need for it.` },
  ]
}

/** The Remind row's choices (A12, 0077) — minutes before each start; tasks' Remind submenu's words. */
export const EVENT_REMIND: readonly { min: number | null; label: string }[] = [
  { min: null, label: 'No reminder' },
  { min: 0, label: 'At start' },
  { min: 5, label: '5 min before' },
  { min: 10, label: '10 min before' },
  { min: 15, label: '15 min before' },
  { min: 30, label: '30 min before' },
  { min: 60, label: '1 hr before' },
]

/** The Remind row: "No reminder", "Remind at start", "Remind 15 min before". */
export function remindLabel(min: number | null | undefined): string {
  if (min == null) return 'No reminder'
  return min === 0 ? 'Remind at start' : `Remind ${EVENT_REMIND.find((o) => o.min === min)?.label ?? `${min} min before`}`
}

export function blockMenuSpec(e: CalendarEvent, ctx: BlockMenuContext = {}): BlockMenuEntry[] {
  const span = eventSpan(e)
  // Menu B (Kai 2026-10-26): Work with AI › (the chat, with a request about this block) and Copy link.
  const extras: BlockMenuEntry[] = [{ key: 'ai', label: 'Work with AI', sub: true }, { key: 'copylink', label: 'Copy link' }]
  if (ctx.mode === 'menu') return menuB(e, ctx, extras, span.end - span.start)
  // A Google event: when it is, where it comes from, Join / Open in Google Calendar; ours to change, the date, time and
  // Delete too. A read-only one (another calendar, someone else's event, a grant without the write scope) Duplicates
  // as an event of our own.
  if (isSynced(e)) {
    const edit = !!e.external_ref?.edit
    return [
      { key: 'date', label: startsLabel(e), hint: edit ? 'Starts' : undefined, sub: edit },
      // F7: the Ends row — ours to change, or whenever the event runs past one day (a read-only one just says so).
      ...(edit || spansDays(rangeOf(e)) ? [{ key: 'ends' as const, label: endsLabel(e), hint: 'Ends', sub: edit }] : []),
      ...(e.all_day ? [{ key: 'time' as const, label: 'All day' }] : crossesDays(e) ? [] : [{ key: 'time' as const, label: clockRange(fromMin(span.start), span.end >= 1440 ? '24:00' : fromMin(span.end)).replace('–', ' – '), hint: durationLabel(span.end - span.start), sub: edit }]),
      { key: 'google', label: `From ${e.source === 'ics' ? 'subscription' : 'Google'} · ${e.external_ref?.calendar ?? 'Calendar'}`, divider: true },
      ...googleRows(e),
      // Sharing: Private is ours to set on any event, a Google or subscribed one too (it is a Busy block to the people you share with).
      privateRow(e, ctx),
      ...(edit ? [deleteRow(e, ctx, isRepeatingBlock(e))] : [{ key: 'duplicate' as const, label: DUPLICATE_AS_MINE }]),
    ]
  }
  const repeating = isRepeatingBlock(e)
  // F7: an event's date row is Starts, with an Ends row (a date, and a time unless all-day) and an All day switch beside the
  // Time row; a task's block is one day and keeps its single Date row.
  const plain = !e.task_id
  const shared = isShared(e)
  const out: BlockMenuEntry[] = [
    ...(shared ? sharedHead(e, ctx) : []),
    { key: 'date', label: plain ? startsLabel(e) : blockDate(e), hint: plain ? 'Starts' : undefined, sub: true },
    ...(plain ? [{ key: 'ends' as const, label: endsLabel(e), hint: 'Ends', sub: true }] : []),
    ...(e.all_day && plain
      ? []
      : e.all_day
        ? [{ key: 'time' as const, label: 'All day' }]
        : plain && crossesDays(e)
          ? []
          : [{ key: 'time' as const, label: clockRange(fromMin(span.start), span.end >= 1440 ? '24:00' : fromMin(span.end)).replace('–', ' – '), hint: durationLabel(span.end - span.start), sub: true }]),
    ...(plain ? [{ key: 'allday' as const, label: 'All day', on: e.all_day }] : []),
    { key: 'project', label: ctx.projectName ?? 'No project', unset: !ctx.projectName, sub: true },
    ...(shared ? [] : [privateRow(e, ctx)]),
  ]
  // A task block repeats through its task's own rule, never on the calendar.
  if (!e.task_id && !shared) out.push({ key: 'repeat', label: repeatLabel(e.recurrence_rule), unset: !e.recurrence_rule, sub: true })
  // A12: an event reminds N minutes before each start. A task block reminds through its task; an
  // all-day block has no start time to count back from.
  if (!e.task_id && !e.all_day) out.push({ key: 'remind', label: remindLabel(e.remind_min), unset: e.remind_min == null, sub: true })
  if (e.task_id && ctx.task) {
    out.push(
      { key: 'complete', label: ctx.task.status === 'done' ? 'Reopen' : 'Complete', divider: true, caption: { label: 'From task', text: ctx.task.title } },
      { key: 'open', label: 'Open task' },
    )
    if (ctx.missed) out.push({ key: 'replan', label: 'Replan…' }) // the calendar's Plan menu, in its place
  }
  if (e.task_id) out.push({ key: 'unschedule', label: 'Unschedule', hint: '⌫', divider: true })
  else {
    // deviation(2026-10-12): §5 drops the Event / Time block kind and Busy / Free; they stay reachable
    // here, one quiet row, so creating a block is not the only place to set them.
    if (!repeating) out.push({ key: 'link', label: 'Link a task…', divider: true })
    out.push({ key: 'more', label: 'More', sub: true, divider: repeating })
  }
  out.push(...(shared ? sharedTail(e) : [deleteRow(e, ctx, repeating)]))
  return out
}

/** A shared event (both of you are on it, 0101): a line that says where it stands, Accept when it is a proposal to me.
 * Private doesn't apply to one (both of you are on it), and it doesn't repeat. */
export const isShared = (e: Pick<CalendarEvent, 'shared_id' | 'task_id' | 'source'>): boolean => !!e.shared_id && !e.task_id && e.source === 'native'

function sharedHead(e: CalendarEvent, ctx: BlockMenuContext): BlockMenuEntry[] {
  const s = sharedState(e)
  if (!s) return []
  return [
    { key: 'shared', label: sharedLine(s, ctx.sharedName ?? 'Them') },
    ...(s === 'invited' ? [{ key: 'accept' as const, label: 'Accept' }] : []),
  ]
}

/** The last rows of a shared event: a proposal I haven't answered is Declined; otherwise Remove from mine (only my calendar) and,
 * last (it is the one the phone's footer shows, and it asks first), Delete for both. */
function sharedTail(e: CalendarEvent): BlockMenuEntry[] {
  if (sharedState(e) === 'invited') return [{ key: 'decline', label: 'Decline', destructive: true, divider: true }]
  return [
    { key: 'removemine', label: 'Remove from mine', divider: true },
    { key: 'deleteboth', label: 'Delete for both', destructive: true },
  ]
}

/** The Private switch (sharing, v1.6.6): on a task's block it is the task's own flag. A Private item is a Busy block to the people you share with. */
function privateRow(e: CalendarEvent, ctx: BlockMenuContext): BlockMenuEntry {
  return { key: 'private', label: 'Private', hint: 'Shows as Busy to people you share with', on: e.task_id ? !!ctx.task?.private : !!e.private }
}

/** "▶ Focus on this" (focus D3): a task block's task, a Time block's first open task, else a plain round. */
export function focusTaskOf<T extends Pick<Task, 'id' | 'status'> & { slot_id?: string | null }>(e: Pick<CalendarEvent, 'id' | 'task_id' | 'seriesId'>, tasks: readonly T[]): T | null {
  if (e.task_id) return tasks.find((t) => t.id === e.task_id) ?? null
  const slot = e.seriesId ?? e.id
  return tasks.find((t) => t.slot_id === slot && t.status === 'todo') ?? null
}

/** p7e A4: ⌫ deletes a plain one-off (Akiflow's Backspace); a repeat asks This / Following / All (cal-clicks). */
function deleteRow(e: CalendarEvent, ctx: BlockMenuContext, repeating: boolean): BlockMenuEntry {
  return { key: 'delete', label: isUntitled(e, ctx.now) ? 'Discard' : 'Delete', destructive: true, sub: false, ...(!e.task_id ? { divider: true } : null), ...(!e.task_id && !repeating ? { hint: '⌫' } : null) }
}

/** Menu B, the right-click (cal-clicks): what the details don't hold — Duplicate, Work with AI ›, Copy link, Delete
 * (the tray sits in its header) — plus the old quick menu's rows it lacked: a task's Complete / Open task / Replan… /
 * Unschedule, and Details (the old Edit / Details) for every other block. */
function menuB(e: CalendarEvent, ctx: BlockMenuContext, extras: BlockMenuEntry[], minutes: number): BlockMenuEntry[] {
  const details: BlockMenuEntry = { key: 'details', label: 'Details' }
  const length: BlockMenuEntry[] = ctx.phoneGrid && canResizePhoneSpan(e)
    ? [{ key: 'length', label: 'Change length', hint: durationLabel(minutes) }]
    : []
  if (isSynced(e)) {
    // A Google event: Join, Open in Google Calendar, Duplicate as my own event — and Delete when it's ours to change.
    return [
      details,
      ...(e.source === 'gcal' && e.external_ref?.edit ? length : []),
      ...googleRows(e).map((r, i) => (i === 0 ? { ...r, divider: true } : r)),
      { key: 'duplicate', label: DUPLICATE_AS_MINE, hint: '⌃D', divider: true },
      ...extras.map((x, i) => (i === 0 ? { ...x, divider: true } : x)),
      ...(e.external_ref?.edit ? [deleteRow(e, ctx, isRepeatingBlock(e))] : []),
    ]
  }
  const out: BlockMenuEntry[] = []
  if (e.task_id && ctx.task) {
    out.push(
      { key: 'complete', label: ctx.task.status === 'done' ? 'Reopen' : 'Complete', caption: { label: 'From task', text: ctx.task.title } },
      ...length, // second, so the phone sheet shows it without a scroll
      { key: 'open', label: 'Open task' },
    )
  } else out.push(details, ...length)
  // Focus D3: "▶ Focus on this" — a Time block or an open task's block lands on Focus, split into rounds.
  const focus = !e.all_day && (e.type === 'time_block' || (e.task_id && ctx.task && ctx.task.status !== 'done'))
  if (e.task_id && ctx.task && ctx.missed) out.push({ key: 'replan', label: 'Replan…' })
  if (isShared(e)) out.push(...sharedHead(e, ctx).filter((r) => r.key === 'accept'))
  if (focus) out.push({ key: 'focus', label: '▶ Focus on this' })
  // Kai 2026-10-17: a copy at the same time (side by side) — an event, or a task's copy blocked at this time;
  // never a Time block (a slot repeats instead). A repeat asks what to copy (cal-clicks; "This" by default).
  if (e.task_id ? !!ctx.task : e.type !== 'time_block') out.push({ key: 'duplicate', label: 'Duplicate', hint: '⌃D', divider: true })
  out.push(...extras.map((x, i) => (i === 0 && !out.at(-1)?.divider ? { ...x, divider: true } : x)))
  if (e.task_id) out.push({ key: 'unschedule', label: 'Unschedule', hint: '⌫', divider: true })
  out.push(...(isShared(e) ? sharedTail(e) : [deleteRow(e, ctx, isRepeatingBlock(e))]))
  return out
}
