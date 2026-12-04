// One notification language everywhere (design-export/Tray and Notifications.dc.html 12k): the title,
// body, actions and sound of every kind, and who gets one at all. Pure — no Deno APIs — so `notify`
// builds its Web Push payloads from it, the app builds its local toasts (focus done, reminders in
// the Windows app) and its history rows from it, and app/src/features/notifications/copy.test.ts
// runs it under the app's vitest (the ritual.ts pattern).
import { minutesOf, RITUAL_ZONE, wallMinutes } from './ritual.ts'
import { dateKey } from '../_shared/zone.ts'

export type NoticeKind = 'task_reminder' | 'event_reminder' | 'routine' | 'morning_digest' | 'evening_nudge' | 'weekly_review' | 'focus_done' | 'break_done' | 'paper_ready' | 'birthday' | 'sync_problem' | 'terms' | 'share_notice' | 'test'

export interface NoticeAction {
  action: 'done' | 'tomorrow' | 'plan' | 'open' | 'shutdown' | 'break' | 'keep' | 'focus_start' | 'focus_stop' | 'review' | 'snooze10' | 'snooze60'
  title: string
}

/** Exactly what the service worker shows (app/public/sw-push.js) and what a toast says. */
export interface Notice {
  kind: NoticeKind
  title: string
  body: string
  /** A newer notice with the same tag replaces the older one instead of stacking. */
  tag: string
  /** In order of likelihood: Chrome shows the first two, Android three, a Windows toast four. */
  actions: NoticeAction[]
  /** Where a click on the notification itself lands. */
  url: string
  /** Silent by default: the digest (12k). Quiet hours make everything silent. */
  silent: boolean
  /** The tasks Done / Tomorrow act on; for Review (paper ready), the capture. */
  taskIds: string[]
  /** A snoozed reminder coming back (0082 remind_again_at): the app's planner marks it so it gets the
   * pack's "snoozed again" sound (app features/notifications/sounds.ts). */
  again?: boolean
}

/** The app_settings columns notify reads (0045 + 0048). Absent/null = the column default. */
export interface NoticePrefs {
  task_reminder_on?: boolean | null
  /** Event reminders (0077). */
  event_reminder_on?: boolean | null
  /** Routine reminders (0062). */
  routine_on?: boolean | null
  morning_digest_on?: boolean | null
  evening_nudge_on?: boolean | null
  /** The weekly review's reminder (0095). */
  review_reminder_on?: boolean | null
  focus_done_on?: boolean | null
  /** Paper capture ready, Birthday, Sync problem (0065). Birthday is off until turned on (12i). */
  paper_ready_on?: boolean | null
  birthday_on?: boolean | null
  sync_problem_on?: boolean | null
  quiet_hours_on?: boolean | null
  quiet_from?: string | null
  quiet_to?: string | null
  /** Off (the default) = no task names in anything that can reach a lock screen. */
  lock_screen_names?: boolean | null
  /** The tray's "Pause notifications for 1 hour". */
  notify_paused_until?: string | null
  /** The 24-hour clock (a device sets it from its own switch). Absent: read from `prefs`, else 12-hour. */
  hour24?: boolean | null
  /** app_settings.prefs (0087): the synced device settings, { key: { v: <stored string>, at } }. notify
   * reads the clock switch from `kf.calViewOptions` here. */
  prefs?: unknown
}

/** Does this person read the 24-hour clock? Their switch (Settings › Calendar & time › Time format,
 * synced in app_settings.prefs); 12-hour when it was never set — the app's own default (lib/clock). */
export function is24h(p: NoticePrefs | null | undefined): boolean {
  if (typeof p?.hour24 === 'boolean') return p.hour24
  try {
    const v = (p?.prefs as Record<string, { v?: unknown } | null> | null | undefined)?.['kf.calViewOptions']?.v
    return typeof v === 'string' && (JSON.parse(v) as { hour24?: unknown } | null)?.hour24 === true
  } catch {
    return false
  }
}

/** "H:MM" wall time as the person reads it: "1:05 PM", or "13:05" on the 24-hour clock. */
export function hhmm(t: string, h24: boolean): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t)
  if (!m) return t
  const h = Number(m[1]) % 24
  return h24 ? `${String(h).padStart(2, '0')}:${m[2]}` : `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`
}

export const QUIET_FROM = '22:30'
export const QUIET_TO = '07:00'

const TOGGLE: Partial<Record<NoticeKind, keyof NoticePrefs>> = {
  task_reminder: 'task_reminder_on',
  event_reminder: 'event_reminder_on',
  routine: 'routine_on',
  morning_digest: 'morning_digest_on',
  evening_nudge: 'evening_nudge_on',
  weekly_review: 'review_reminder_on',
  focus_done: 'focus_done_on',
  break_done: 'focus_done_on', // a break's end shares the Focus switch
  paper_ready: 'paper_ready_on',
  birthday: 'birthday_on',
  sync_problem: 'sync_problem_on',
}

/** 12i draws Birthday's switch off; every other kind starts on (the 0065 column defaults). */
const OFF_UNTIL_ASKED: readonly NoticeKind[] = ['birthday']

/** The kind's own switch (Settings → Notifications → Kinds). Kinds without one are always on; an
 * unset switch (no settings row yet) is the kind's default. */
export function kindOn(kind: NoticeKind, p: NoticePrefs | null | undefined): boolean {
  const key = TOGGLE[kind]
  if (!key) return true
  const v = p?.[key]
  return v == null ? !OFF_UNTIL_ASKED.includes(kind) : v !== false
}

export function isPaused(p: NoticePrefs | null | undefined, now: Date): boolean {
  return !!p?.notify_paused_until && new Date(p.notify_paused_until).getTime() > now.getTime()
}

/** Inside quiet hours (on by default, 22:30–07:00 on the user's wall clock — `zone`, their
 * app_settings.timezone; the window may cross midnight). */
export function inQuietHours(p: NoticePrefs | null | undefined, now: Date, zone: string = RITUAL_ZONE): boolean {
  if (p?.quiet_hours_on === false) return false
  const from = minutesOf(p?.quiet_from) ?? minutesOf(QUIET_FROM)!
  const to = minutesOf(p?.quiet_to) ?? minutesOf(QUIET_TO)!
  const m = wallMinutes(now, zone)
  return from <= to ? m >= from && m < to : m >= from || m < to
}

/** What actually goes out: nothing when the kind is off or notifications are paused; silent in
 * quiet hours ("nothing makes a sound"). A test always goes, as built. */
export function deliver(n: Notice, p: NoticePrefs | null | undefined, now: Date, zone: string = RITUAL_ZONE): Notice | null {
  if (n.kind === 'test') return n
  if (!kindOn(n.kind, p) || isPaused(p, now)) return null
  return inQuietHours(p, now, zone) ? { ...n, silent: true } : n
}

const showNames = (p: NoticePrefs | null | undefined) => p?.lock_screen_names === true

/** "9:50 AM" on `zone`'s wall clock, or "09:50" when `h24`. */
export function clock(iso: string, zone: string = RITUAL_ZONE, h24 = false): string {
  return hhmm(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)), h24)
}

/** "6:00–7:30 PM" (the meridiem once when both ends share it), "18:00–19:30". */
function span(from: string, to: string, zone: string, h24: boolean): string {
  const a = clock(from, zone, h24)
  const b = clock(to, zone, h24)
  return !h24 && a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`
}

export interface ReminderTask {
  id: string
  title: string
  due_at?: string | null
  /** The task's project, when there is one ("09:50 · Car"). */
  project?: string | null
}

/** "in 10 min" before the time, "now" at it, "at 2:00 PM" more than an hour off. */
function lead(dueAt: string, now: Date, zone: string, h24: boolean): string {
  const min = Math.round((new Date(dueAt).getTime() - now.getTime()) / 60_000)
  if (min <= 0) return 'now'
  return min < 60 ? `in ${min} min` : `at ${clock(dueAt, zone, h24)}`
}

/** Task reminder: "Call the tyre supplier · in 10 min" / "09:50 · Car" · Done · In 10 min · In 1 hour ·
 * Tomorrow (snooze, Kai 2026-10-17: the reminder again later — 0082 remind_again_at — the task stays put).
 * Several at once are one grouped notice ("3 reminders"). Private (lock-screen names off): "A reminder". */
export function reminderNotice(tasks: readonly ReminderTask[], p: NoticePrefs | null | undefined, now: Date, zone: string = RITUAL_ZONE): Notice {
  const names = showNames(p)
  const h24 = is24h(p)
  const taskIds = tasks.map((t) => t.id)
  if (tasks.length === 1) {
    const t = tasks[0]
    const body = [t.due_at ? clock(t.due_at, zone, h24) : '', t.project ?? ''].filter(Boolean).join(' · ')
    return {
      kind: 'task_reminder',
      title: names ? (t.due_at ? `${t.title} · ${lead(t.due_at, now, zone, h24)}` : t.title) : 'A reminder',
      body: names ? body : 'Unlock to see it',
      tag: `reminder-${t.id}`,
      actions: [
        { action: 'done', title: 'Done' },
        { action: 'snooze10', title: 'In 10 min' },
        { action: 'snooze60', title: 'In 1 hour' },
        { action: 'tomorrow', title: 'Tomorrow' },
      ],
      url: `/tasks?focus=${t.id}`,
      silent: false,
      taskIds,
    }
  }
  const shown = tasks.slice(0, 3).map((t) => t.title).join(' · ')
  return {
    kind: 'task_reminder',
    title: `${tasks.length} reminders`,
    body: names ? (tasks.length > 3 ? `${shown} · +${tasks.length - 3} more` : shown) : 'Unlock to see them',
    tag: 'reminders',
    actions: [
      { action: 'open', title: 'Open' },
      { action: 'snooze10', title: 'In 10 min' },
      { action: 'snooze60', title: 'In 1 hour' },
    ],
    url: '/today',
    silent: false,
    taskIds,
  }
}

export interface ReminderEvent {
  /** An occurrence's id (`<row id>::<start>`) or the one-off's. */
  id: string
  title: string
  starts_at: string
  ends_at: string
}

/** Event reminder (0077, A12): "Gym · in 15 min" / "6:00–7:30 PM" · Open (the calendar on that day).
 * Several at once are one notice ("2 events"). Private (lock-screen names off): "An event · in 15 min". */
export function eventReminderNotice(events: readonly ReminderEvent[], p: NoticePrefs | null | undefined, now: Date, zone: string = RITUAL_ZONE): Notice {
  const names = showNames(p)
  const h24 = is24h(p)
  const day = `/calendar?date=${dateKey(new Date(events[0].starts_at), zone)}`
  if (events.length === 1) {
    const [e] = events
    return {
      kind: 'event_reminder',
      title: `${names ? e.title : 'An event'} · ${lead(e.starts_at, now, zone, h24)}`,
      body: names ? span(e.starts_at, e.ends_at, zone, h24) : 'Unlock to see it',
      tag: `event-${e.id}`,
      actions: [{ action: 'open', title: 'Open' }],
      url: day,
      silent: false,
      taskIds: [],
    }
  }
  const shown = events.slice(0, 3).map((e) => e.title).join(' · ')
  return {
    kind: 'event_reminder',
    title: `${events.length} events`,
    body: names ? (events.length > 3 ? `${shown} · +${events.length - 3} more` : shown) : 'Unlock to see them',
    tag: 'events',
    actions: [{ action: 'open', title: 'Open' }],
    url: day,
    silent: false,
    taskIds: [],
  }
}

/** Morning digest: "Good morning — 3 to tend today" / "✶ GCI homework 1 — NumPy, then the lecture 2
 * survey and Skim OS lectures 1 + 2." · Plan my day · Open. Silent by default. `top3` = today's picks,
 * goal first (_shared/today.ts); `overdue` (2026-10-12, in place of the old hourly "Overdue" push) adds
 * "4 overdue." — a count, never a name. */
export function digestNotice(top3: readonly string[], p: NoticePrefs | null | undefined, overdue = 0): Notice {
  const [goal, ...rest] = top3
  const said = !goal
    ? 'Nothing picked yet — plan the day.'
    : showNames(p)
      ? `✶ ${goal}${rest.length ? `, then ${rest.join(' and ')}` : ''}.`
      : 'Unlock to see them'
  const body = overdue > 0 ? `${said.endsWith('.') ? said : `${said}.`} ${overdue} overdue.` : said
  return {
    kind: 'morning_digest',
    title: goal ? `Good morning — ${top3.length} to tend today` : 'Good morning',
    body,
    tag: 'morning-digest',
    actions: [
      { action: 'plan', title: 'Plan my day' },
      { action: 'open', title: 'Open' },
    ],
    url: '/today',
    silent: true,
    taskIds: [],
  }
}

/** Evening nudge: "The garden’s ready to close" / "4 done · 2 left" · Shut down. */
export function nudgeNotice(done: number, left: number): Notice {
  return {
    kind: 'evening_nudge',
    title: 'The garden’s ready to close',
    body: `${done} done · ${left} left`,
    tag: 'evening-nudge',
    actions: [{ action: 'shutdown', title: 'Shut down' }],
    url: '/today?ritual=evening',
    silent: false,
    taskIds: [],
  }
}

/** Weekly review (0095): "Ten quiet minutes to close the week" · Start review. The tag names the review week, so it never repeats within one. */
export function reviewNotice(weekKey: string): Notice {
  return {
    kind: 'weekly_review',
    title: 'Weekly review',
    body: 'Ten quiet minutes to close the week.',
    tag: `weekly-review-${weekKey}`,
    actions: [{ action: 'open', title: 'Start review' }],
    url: '/weekly-review',
    silent: false,
    taskIds: [],
  }
}

/** Focus done: "25 minutes tended ✿" / the task · Break 5 min · Keep going. Local, from the timer. */
export function focusDoneNotice(minutes: number, task: string | null, breakMin: number, p: NoticePrefs | null | undefined): Notice {
  return {
    kind: 'focus_done',
    title: `${minutes} minutes tended ✿`,
    body: task ? (showNames(p) ? task : 'A focus timer') : 'A round well kept',
    tag: 'focus-done',
    actions: [
      { action: 'break', title: `Break ${breakMin} min` },
      { action: 'keep', title: 'Keep going' },
    ],
    url: '/focus',
    silent: false,
    taskIds: [],
  }
}

/** A focus break ran out: "Back to it" when the next round started by itself (just opens the app), else
 * "Break’s over" with Start / Stop. Local, from the timer (TrayBridge). Private: no task name. */
export function breakDoneNotice(nextRound: number, totalRounds: number, task: string | null, autoStarted: boolean, p: NoticePrefs | null | undefined): Notice {
  const name = task && showNames(p) ? ` · ${task}` : ''
  return {
    kind: 'break_done',
    title: autoStarted ? 'Back to it' : 'Break’s over',
    body: autoStarted ? `Round ${nextRound} of ${totalRounds}${name}` : `Ready for round ${nextRound}?${name}`,
    tag: 'focus-break',
    actions: autoStarted
      ? []
      : [
          { action: 'focus_start', title: 'Start' },
          { action: 'focus_stop', title: 'Stop' },
        ],
    url: '/focus',
    silent: false,
    taskIds: [],
  }
}

export interface ReminderRoutineCopy {
  id: string
  name: string
  /** 'HH:MM' or Postgres's 'HH:MM:SS'. */
  clock_time: string
}

/** Routine reminder (0062): "Stretch — 7:30 AM" · Open. Several at once are one notice ("2 routines —
 * 07:30" / "Stretch · Journal"). Private (lock-screen names off): "A routine — 7:30 AM". */
export function routineNotice(routines: readonly ReminderRoutineCopy[], p: NoticePrefs | null | undefined): Notice {
  const names = showNames(p)
  const at = hhmm(routines[0].clock_time, is24h(p))
  const one = routines.length === 1
  const shown = routines.slice(0, 3).map((r) => r.name).join(' · ') + (routines.length > 3 ? ` · +${routines.length - 3} more` : '')
  return {
    kind: 'routine',
    title: `${one ? (names ? routines[0].name : 'A routine') : `${routines.length} routines`} — ${at}`,
    body: one ? (names ? '' : 'Unlock to see it') : names ? shown : 'Unlock to see them',
    tag: one ? `routine-${routines[0].id}` : 'routines',
    actions: [{ action: 'open', title: 'Open' }],
    url: '/routines',
    silent: false,
    taskIds: [],
  }
}

/** A read line below this confidence wants a look — the app's paper/paperMath.ts CHECK_BELOW
 * (copy.test.ts keeps the two equal). */
export const CHECK_BELOW = 0.7

export interface ReadCapture {
  id: string
  /** The page's own title as read ("OS lecture 3"), when it has one. */
  title: string | null
  items: readonly { confidence: number }[]
}

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`

/** Paper capture ready (12h/12k): "Your page is read — 7 things" / "From “OS lecture 3”. 2 need a
 * quick look." · Review. Silent (Captures). Private: "A page is ready". */
export function paperReadyNotice(c: ReadCapture, p: NoticePrefs | null | undefined): Notice {
  const unsure = c.items.filter((i) => i.confidence < CHECK_BELOW).length
  const body = [c.title ? `From “${c.title}”.` : '', unsure ? `${unsure} ${unsure === 1 ? 'needs' : 'need'} a quick look.` : ''].filter(Boolean).join(' ')
  const names = showNames(p)
  return {
    kind: 'paper_ready',
    title: names ? `Your page is read — ${things(c.items.length)}` : 'A page is ready',
    body: names ? body : 'Unlock to see it',
    tag: `paper-${c.id}`,
    actions: [{ action: 'review', title: 'Review' }],
    url: '/inbox',
    silent: true,
    taskIds: [c.id],
  }
}

export interface BirthdayPerson {
  id: string
  name: string
  /** Days since the last interaction logged with them; null = none. */
  lastSpokeDays: number | null
}

const lastSpoke = (d: number | null) => (d === null ? '' : d === 0 ? 'Last spoke today.' : d === 1 ? 'Last spoke yesterday.' : `Last spoke ${d} days ago.`)

/** Birthday (12k): "Omar’s birthday is today" / "Last spoke 12 days ago." · Open Omar. Silent
 * (People). Several on one day are one notice ("2 birthdays today"). Private: "A birthday" — and the
 * button says Open, never the name. `inDays` 7 = the week-ahead heads-up (P7 7b): "… is in a week". */
export function birthdayNotice(people: readonly BirthdayPerson[], p: NoticePrefs | null | undefined, inDays = 0): Notice {
  const names = showNames(p)
  const when = inDays ? 'in a week' : 'today'
  const soon = inDays ? '-soon' : ''
  if (people.length === 1) {
    const [b] = people
    return {
      kind: 'birthday',
      title: names ? `${b.name}’s birthday is ${when}` : inDays ? `A birthday ${when}` : 'A birthday',
      body: names ? lastSpoke(b.lastSpokeDays) : 'Unlock to see it',
      tag: `birthday${soon}-${b.id}`,
      actions: [{ action: 'open', title: names ? `Open ${b.name}` : 'Open' }],
      url: `/people/${b.id}`,
      silent: true,
      taskIds: [],
    }
  }
  const shown = people.slice(0, 3).map((b) => b.name).join(' · ') + (people.length > 3 ? ` · +${people.length - 3} more` : '')
  return {
    kind: 'birthday',
    title: `${people.length} birthdays ${when}`,
    body: names ? shown : 'Unlock to see them',
    tag: `birthdays${soon}`,
    actions: [{ action: 'open', title: 'Open' }],
    url: '/people',
    silent: true,
    taskIds: [],
  }
}

/** Sync problem (12k, this device only): "2 changes are waiting to sync" / "They’re safe on this
 * device. We’ll keep trying." · Open. Silent (Sync). No names in it, so nothing to hide. `parked` =
 * the server set them aside (outbox dead letters): nothing retries those, so it says what the app's
 * own toast says (lib/outbox.ts) rather than "we’ll keep trying". */
export function syncNotice(n: number, parked = false): Notice {
  const one = n === 1
  return {
    kind: 'sync_problem',
    title: parked ? `${n} ${one ? 'change' : 'changes'} couldn’t be saved` : `${n} ${one ? 'change is' : 'changes are'} waiting to sync`,
    body: parked ? 'Set aside so the rest sync on.' : `${one ? 'It’s' : 'They’re'} safe on this device. We’ll keep trying.`,
    tag: 'sync-problem',
    actions: [{ action: 'open', title: 'Open' }],
    url: '/today',
    silent: true,
    taskIds: [],
  }
}

export function testNotice(): Notice {
  return {
    kind: 'test',
    title: 'Kai’s Flow',
    body: 'Test notification — this device can show them.',
    tag: 'test',
    actions: [],
    url: '/settings',
    silent: false,
    taskIds: [],
  }
}

/** The Terms of Use / Privacy Policy changed (0083, docs/LEGAL.md): notify's hourly `terms` sweep, once
 * per version. No toggle of its own (kindOn: always on); pause and quiet hours still apply. The app
 * asks them to agree when it opens, so Review just opens it. */
export function termsNotice(): Notice {
  return {
    kind: 'terms',
    title: 'Our terms changed',
    body: 'Tap to review',
    tag: 'terms',
    actions: [{ action: 'open', title: 'Review' }],
    url: '/today',
    silent: false,
    taskIds: [],
  }
}

/** One partner notice (0103 share_notices), as notify and the Today strip read it. The payload is ALREADY masked to the
 * viewer's level on the server ({ verb, what?, at? }): nothing here can add detail, only drop it. */
export interface ShareNoticeRow {
  actor_name: string
  kind: string
  payload: { verb?: string | null; what?: string | null; at?: string | null }
  /** How many of it folded into this one (one notice per 5 minutes). */
  n: number
}

/** "Fri 8 PM", "Fri 20:00": the weekday and the time on the viewer's own clock (on the hour, no minutes). */
export function noticeWhen(iso: string, zone: string, h24: boolean): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(new Date(iso))
  const t = clock(iso, zone, h24)
  return `${day} ${h24 ? t : t.replace(':00 ', ' ')}`
}

/** "Reem added Dinner, Fri 8 PM" / "Reem added something, Fri 8 PM" / "Reem added 3 things". `names` false (a lock screen, by default):
 * the busy wording - "something", "3 things" - whatever the payload held. A folded notice (n > 1) drops the time. */
export function shareNoticeLine(r: ShareNoticeRow, zone: string = RITUAL_ZONE, h24 = false, names = true): string {
  const verb = (r.payload.verb ?? '').trim() || 'updated'
  const many = r.n > 1
  const what = many
    ? (names && r.payload.what?.includes('{n}') ? r.payload.what.replace('{n}', String(r.n)) : `${r.n} things`)
    : (names ? (r.payload.what ?? '').replace('{n}', String(r.n)).trim() : '') || 'something'
  const at = !many && r.payload.at ? `, ${noticeWhen(r.payload.at, zone, h24)}` : ''
  return `${r.actor_name} ${verb} ${what}${at}`
}

/** Partner notices (migration 0103, kind 'share_notice'): one push for one person's due notices, as one line. No switch of its own here:
 * the per-kind Off / In-app / Push switch is on the connection and decided what was stored; pause and quiet hours still apply
 * (quiet hours already held it, so a notice rarely lands inside them). Names are on the lock screen only when that switch is on. */
export function shareNotice(rows: ShareNoticeRow[], actorId: string, p: NoticePrefs | null | undefined, zone: string = RITUAL_ZONE): Notice {
  const h24 = is24h(p)
  const names = showNames(p)
  const who = rows[0]?.actor_name ?? 'Someone'
  const lines = rows.map((r) => shareNoticeLine(r, zone, h24, names))
  const one = lines.length === 1
  return {
    kind: 'share_notice',
    title: one ? lines[0] : `From ${who}`,
    body: one ? 'In Kai’s Flow' : lines.map((l) => l.slice(who.length + 1)).join(' · '),
    tag: `share-${actorId}`,
    actions: [{ action: 'open', title: 'Open' }],
    url: '/today',
    silent: false,
    taskIds: [],
  }
}
