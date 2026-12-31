// P4: Web Push sender — digests, evening nudges, task, event (0077) and routine reminders, birthdays, a
// changed Terms of Use / Privacy Policy (`terms`, 0083 — hourly, once per version). Invoked by
// pg_cron (via pg_net) on a schedule, by capture-image when a page is read to the end (paper ready),
// and by a manual "send test" button in Settings.
//
// Tray & notifications (2026-10-04): every payload is a `Notice` from copy.ts — the drawn title,
// body and actions (Tray and Notifications.dc.html 12k) that app/public/sw-push.js shows as is —
// and each user's Settings → Notifications decide it (copy.ts `deliver`): a kind turned off or
// "Pause notifications for 1 hour" sends nothing, quiet hours send silently, and with "Show task
// names on the lock screen" off (the default) no task name is in the payload at all.
//
// FIX-0 / S1: two callers, two branches, and nothing is ever fanned out across users.
//  - pg_cron (service-role key from Vault): builds each user's payload from that user's rows only
//    and sends it to that user's devices only. capture-image (the runtime's service-role key) asks
//    for one capture's owner only: `{kind: 'paper_ready', capture_id}`.
//  - a signed-in user: may only send `test`, and only to their own devices.
//  Anyone else (no token, the public anon key) gets 401.
//
// SEC-2: whichever branch, a push is only ever POSTed to a known Web Push service
// (push-endpoint.ts); any other stored endpoint is skipped and counted, never contacted.
import * as webpush from 'jsr:@negrel/webpush@0.5.0'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { isServiceRole, requireUser } from '../_shared/auth.ts'
import { corsHeadersFor, jsonResponse } from '../_shared/cors.ts'
import { endpointHost, isKnownPushEndpoint } from './push-endpoint.ts'
import { dayBounds, ritualDue, ritualOn, shutDownOn, type RitualSettings } from './ritual.ts'
import { routinesDueAt, type ReminderRoutine } from './routine.ts'
import { birthdayDue, birthdayGroups, type PersonFacts } from './birthday.ts'
import { dateKey, dayWindow, userZone } from '../_shared/zone.ts'
import { reviewClosed, reviewWeekOn, weeklyReviewDue, type ReviewSettings } from './review.ts'
import { todaysTop3, type Top3Row } from '../_shared/today.ts'
import { eventRemindersDue, reminderKey, type RemindRow } from '../_shared/eventReminder.ts'
import type { RuleBetween } from '../_shared/series.ts'
import { birthdayNotice, deliver, is24h, digestNotice, eventReminderNotice, kindOn, nudgeNotice, paperReadyNotice, reminderNotice, reviewNotice, routineNotice, shareNotice, termsNotice, testNotice, type Notice, type NoticePrefs, type ShareNoticeRow } from './copy.ts'
import { LEGAL_KEY, PRIVACY_VERSION, TERMS_VERSION } from '../_shared/legal.ts'
// rrule is CommonJS: Deno takes its default export only (see mcp/index.ts).
import rrulePkg from 'npm:rrule@2'
const { RRule } = rrulePkg

/** A repeating event's occurrences (0061) — app/src/features/calendar/series.ts's rrule half. */
const ruleBetween: RuleBetween = (rule, dtstart, after, before) => new RRule({ ...RRule.parseString(rule), dtstart }).between(after, before, true)

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const VAPID_KEYS_JSON = Deno.env.get('VAPID_KEYS')!
const CONTACT_EMAIL = Deno.env.get('VAPID_CONTACT_EMAIL') ?? 'mailto:example@example.com'

// 'overdue' is gone (2026-10-12): an hourly push nobody could turn off. Migration 0062 unschedules its
// cron job; the morning digest says "N overdue" instead.
type NotifyKind = 'morning_digest' | 'evening_nudge' | 'weekly_review' | 'task_reminder' | 'event_reminder' | 'routine' | 'birthday' | 'test'
const KINDS: readonly string[] = ['morning_digest', 'evening_nudge', 'weekly_review', 'task_reminder', 'event_reminder', 'routine', 'birthday', 'test']

/** One user's app_settings row as notify reads it (select('*'), so a function deployed before
 * migration 0048 still runs: the missing columns read as their defaults). */
type UserPrefs = RitualSettings & NoticePrefs & ReviewSettings & { user_id: string }

interface Subscription {
  id: string
  user_id: string
  endpoint: string
  keys: { p256dh: string; auth: string } // PushSubscription.toJSON().keys, as the client stores it
}

interface SendResult {
  attempted: number
  sent: number
  pruned: number
  /** SEC-2: this user's devices whose endpoint is not a known push service — never contacted. */
  skipped_endpoints: number
}

// Everything time-relative is computed once per invocation so every user in a cron run is judged
// against the same clock (as the old single-payload version was). "Today" and every wall-clock
// time are each user's own: their app_settings.timezone (user time zones, 2026-10-04).
interface RunClock {
  now: Date
  nowIso: string
  reminderWindowStart: string
}

/** A task reminder due in the sweep's 10-minute window: its own (reminder_at, not sent yet), or a snoozed
 * one's "In 10 min" / "In 1 hour" (0082 remind_again_at, cleared once sent). A PostgREST `or` filter. */
function reminderDue(clock: RunClock): string {
  const window = (col: string) => `${col}.lte.${clock.nowIso},${col}.gte.${clock.reminderWindowStart}`
  return `and(reminder_sent.eq.false,${window('reminder_at')}),and(${window('remind_again_at')})`
}

function runClock(): RunClock {
  const now = Date.now()
  return {
    now: new Date(now),
    nowIso: new Date(now).toISOString(),
    reminderWindowStart: new Date(now - 10 * 60 * 1000).toISOString(),
  }
}

/** The in-app history (Activity) keeps what was sent, always with names (it's behind the lock).
 * `ref`: what its button opens (paper ready: capture_id; one birthday: person_id). */
async function logNotice(supabase: SupabaseClient, userId: string, n: Notice, ref: Record<string, string | string[]> = {}): Promise<{ message: string } | null> {
  const { error } = await supabase.from('activity_log').insert({
    id: crypto.randomUUID(),
    user_id: userId,
    event_type: `notify.${n.kind}`,
    entity_type: 'notification',
    entity_id: crypto.randomUUID(),
    payload: { title: n.title, body: n.body, ...ref },
  })
  return error // `terms` needs it (the row is its "told" mark); the others carry on without
}

/** The history keeps names (it's behind the lock) but still the person's own clock. */
const NAMES = (p: NoticePrefs | undefined): NoticePrefs => ({ lock_screen_names: true, hour24: is24h(p) })

/** One user's notice (birthday: one per group), built only from that user's rows; `prefs` = their own settings. */
async function buildPayload(
  supabase: SupabaseClient,
  kind: NotifyKind,
  userId: string,
  clock: RunClock,
  prefs: UserPrefs | undefined,
): Promise<Notice | Notice[] | null> {
  if (kind === 'test') return testNotice()
  const zone = userZone(prefs?.timezone)

  if (kind === 'morning_digest') {
    // Today's Top 3 as Today draws it (_shared/today.ts): a pick moved to a later day isn't one, the
    // goal (top3_rank 1) first. Overdue: open, not someday or paused, dated before the user's today.
    const todayStart = dayWindow(clock.now, zone).start.toISOString()
    const [picks, late] = await Promise.all([
      supabase
        .from('tasks')
        .select('title, status, someday, paused, deleted_at, due_at, scheduled_start, top3, top3_rank, created_at')
        .eq('user_id', userId)
        .eq('top3', true)
        .eq('status', 'todo')
        .eq('someday', false)
        .is('deleted_at', null),
      supabase
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('status', 'todo')
        .eq('someday', false)
        .eq('paused', false)
        .is('deleted_at', null)
        .or(`due_at.lt.${todayStart},and(due_at.is.null,scheduled_start.lt.${todayStart})`),
    ])
    if (picks.error || late.error) throw picks.error ?? late.error
    const top3 = todaysTop3((picks.data ?? []) as (Top3Row & { title: string })[], clock.now, zone).map((t) => t.title)
    const n = digestNotice(top3, prefs, late.count ?? 0)
    if (deliver(n, prefs, clock.now, zone)) await logNotice(supabase, userId, digestNotice(top3, NAMES(prefs), late.count ?? 0))
    return n
  }

  if (kind === 'evening_nudge') {
    // "4 done · 2 left": finished today, and still open for today (due today or before) — the user's today.
    const day = dayBounds(clock.now, zone)
    const [done, left, shut] = await Promise.all([
      supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'done').is('deleted_at', null).gte('completed_at', day.start).lt('completed_at', day.end),
      supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'todo').eq('someday', false).eq('paused', false).is('deleted_at', null).lt('due_at', day.end),
      // A29: the app's `ritual.finished` rows (notify/ritual.ts shutDownOn). A loop day began at most 28
      // hours ago, so two days of rows cover it, on the (user_id, created_at) index.
      supabase
        .from('activity_log')
        .select('payload')
        .eq('user_id', userId)
        .eq('event_type', 'ritual.finished')
        .gte('created_at', new Date(clock.now.getTime() - 2 * 86_400_000).toISOString()),
    ])
    if (done.error || left.error || shut.error) throw done.error ?? left.error ?? shut.error
    if (shutDownOn(shut.data ?? [], clock.now, zone)) return null // Shut down is done: the day is closed
    if ((done.count ?? 0) + (left.count ?? 0) === 0) return null // an empty day has nothing to close
    const n = nudgeNotice(done.count ?? 0, left.count ?? 0)
    if (deliver(n, prefs, clock.now, zone)) await logNotice(supabase, userId, n)
    return n
  }

  if (kind === 'weekly_review') {
    // The review week "now" is in; a close (or a reopen) in the last 9 days says whether it is done.
    const week = reviewWeekOn(prefs, clock.now, zone)
    if (!week) return null // a manual (unscheduled) run off the review day
    const { data: rows, error } = await supabase
      .from('activity_log')
      .select('event_type, payload, created_at')
      .eq('user_id', userId)
      .in('event_type', ['review.week_closed', 'review.week_reopened'])
      .gte('created_at', new Date(clock.now.getTime() - 9 * 86_400_000).toISOString())
      .order('created_at', { ascending: true })
    if (error) throw error
    if (reviewClosed(rows ?? [], week, prefs, zone)) return null
    const n = reviewNotice(week)
    if (deliver(n, prefs, clock.now, zone)) await logNotice(supabase, userId, n)
    return n
  }

  if (kind === 'task_reminder') {
    const { data: due } = await supabase
      .from('tasks')
      .select('id, title, due_at, reminder_at, project_id, project:projects(name)')
      .eq('user_id', userId)
      .eq('status', 'todo')
      .is('deleted_at', null) // a task in Trash never reminds
      .eq('paused', false) // nor a paused series (Perennials ‖) until it's resumed
      .or(reminderDue(clock))
    if (!due || due.length === 0) return null
    const tasks = due.map((t) => {
      const project = t.project as { name?: string } | { name?: string }[] | null
      return { id: t.id as string, title: t.title as string, due_at: t.due_at as string | null, reminder_at: t.reminder_at as string | null, project_id: t.project_id as string | null, project: (Array.isArray(project) ? project[0] : project)?.name ?? null }
    })
    for (const task of tasks) {
      const said = reminderNotice([task], NAMES(prefs), clock.now, zone)
      // A snoozed reminder (0082 remind_again_at) is sent once: cleared here. `reminder_sent` only when the
      // task's own reminder was the due one — a snooze before it mustn't swallow it.
      const own = !!task.reminder_at && Date.parse(task.reminder_at) <= clock.now.getTime()
      await supabase.from('tasks').update({ remind_again_at: null, ...(own ? { reminder_sent: true } : {}) }).eq('id', task.id).eq('user_id', userId)
      await supabase.from('activity_log').insert({
        id: crypto.randomUUID(),
        user_id: userId,
        event_type: 'task.reminder_sent',
        entity_type: 'task',
        entity_id: task.id,
        payload: { title: task.title, project_id: task.project_id, notice: { title: said.title, body: said.body } },
      })
    }
    return reminderNotice(tasks, prefs, clock.now, zone)
  }

  if (kind === 'event_reminder') {
    // A12 / 0077: every occurrence whose start minus remind_min fell in the last 10 minutes
    // (_shared/eventReminder.ts — the device planner's rule too). Never a Google event; a subscribed one (0094, a feed's
    // VALARM) does, read apart: it never repeats (the feed arrives expanded) and a feed holds thousands of rows against
    // PostgREST's 1000, so only what starts within a day of the window.
    const cols = 'id, title, starts_at, ends_at, all_day, source, remind_min, recurrence_rule, recurrence_exdates, deleted_at'
    const [own, subscribed] = await Promise.all([
      supabase.from('calendar_events').select(cols).eq('user_id', userId).not('remind_min', 'is', null).eq('source', 'native').is('deleted_at', null),
      supabase.from('calendar_events').select(cols).eq('user_id', userId).not('remind_min', 'is', null).eq('source', 'ics').is('deleted_at', null)
        .gte('starts_at', clock.reminderWindowStart).lte('starts_at', new Date(clock.now.getTime() + 1441 * 60_000).toISOString()),
    ])
    if (own.error) throw own.error
    if (subscribed.error) throw subscribed.error
    const rows = [...(own.data ?? []), ...(subscribed.data ?? [])]
    const due = eventRemindersDue(rows as (RemindRow & { title: string })[], new Date(clock.reminderWindowStart), clock.now, zone, ruleBetween)
    // Off or paused: nothing goes out and nothing is claimed.
    if (due.length === 0 || !deliver(eventReminderNotice(due.map((d) => d.event), prefs, clock.now, zone), prefs, clock.now, zone)) return null
    // Claim each occurrence with its history row BEFORE the push: 0077's unique index turns a second
    // sweep over the same window (or an overlapping run) into a 23505 here, and that one is skipped.
    const fresh: (RemindRow & { title: string })[] = []
    for (const { event } of due) {
      const said = eventReminderNotice([event], NAMES(prefs), clock.now, zone)
      const { eventId, startsAt } = reminderKey(event)
      const { error: claimError } = await supabase.from('activity_log').insert({
        id: crypto.randomUUID(),
        user_id: userId,
        event_type: 'notify.event_reminder',
        entity_type: 'notification',
        entity_id: eventId,
        payload: { title: said.title, body: said.body, event_id: eventId, starts_at: startsAt },
      })
      if (claimError?.code === '23505') continue // already sent
      if (claimError) throw claimError
      fresh.push(event)
    }
    return fresh.length ? eventReminderNotice(fresh, prefs, clock.now, zone) : null
  }

  if (kind === 'birthday') {
    // 08:00 on the user's clock (runForAllUsers picks the tick): whose birthday is today, and whose is a
    // week out (P7 7b), each with how long since you last spoke (their newest interaction up to today) —
    // notify/birthday.ts birthdayGroups, which the Windows/Android apps plan with too.
    const { data: people, error } = await supabase.from('people').select('id, name, facts').eq('user_id', userId)
    if (error) throw error
    const today = dateKey(clock.now, zone)
    const all = (people ?? []) as PersonFacts[]
    const ids = birthdayGroups(all, [], today, zone).flatMap((g) => g.people.map((b) => b.id))
    if (ids.length === 0) return null
    const { data: spoke, error: spokeError } = await supabase
      .from('interactions')
      .select('person_id, occurred_at')
      .eq('user_id', userId)
      .in('person_id', ids)
      .lt('occurred_at', dayWindow(clock.now, zone).end.toISOString())
    if (spokeError) throw spokeError
    const notices: Notice[] = []
    for (const g of birthdayGroups(all, spoke ?? [], today, zone)) {
      const n = birthdayNotice(g.people, prefs, g.inDays)
      if (deliver(n, prefs, clock.now, zone)) await logNotice(supabase, userId, birthdayNotice(g.people, NAMES(prefs), g.inDays), g.people.length === 1 ? { person_id: g.people[0].id } : { person_ids: g.people.map((p) => p.id) })
      notices.push(n)
    }
    return notices
  }

  // routine: the reminders whose time is on this tick, on the days their cadence has, not yet checked
  // off today (notify/routine.ts). Logged to the history like the digest — only when it goes out.
  const { data: routines, error } = await supabase
    .from('routines')
    .select('id, name, clock_time, cadence, active')
    .eq('user_id', userId)
    .eq('active', true)
    .not('clock_time', 'is', null)
  if (error) throw error
  // Most ticks nothing is due; only then are the check-offs read (yesterday's too: a 23:58 reminder
  // sent on the 00:00 tick belongs to yesterday).
  const onTick = routinesDueAt((routines ?? []) as ReminderRoutine[], [], clock.now, zone)
  if (onTick.length === 0) return null
  const { data: done, error: doneError } = await supabase
    .from('routine_completions')
    .select('routine_id, completed_on')
    .eq('user_id', userId)
    .in('routine_id', onTick.map((r) => r.id))
    .gte('completed_on', dateKey(new Date(clock.now.getTime() - 86_400_000), zone))
  if (doneError) throw doneError
  const due = routinesDueAt(onTick, done ?? [], clock.now, zone) as (ReminderRoutine & { clock_time: string })[]
  if (due.length === 0) return null
  const n = routineNotice(due, prefs)
  if (deliver(n, prefs, clock.now, zone)) await logNotice(supabase, userId, routineNotice(due, NAMES(prefs)))
  return n
}

let appServerPromise: Promise<webpush.ApplicationServer> | null = null
function appServer(): Promise<webpush.ApplicationServer> {
  appServerPromise ??= (async () => {
    const vapidKeys = await webpush.importVapidKeys(JSON.parse(VAPID_KEYS_JSON), { extractable: false })
    return await webpush.ApplicationServer.new({ contactInformation: CONTACT_EMAIL, vapidKeys })
  })().catch((e) => {
    appServerPromise = null // don't pin a failed VAPID import for the life of the worker
    throw e
  })
  return appServerPromise
}

/** Sends one user's payload to that user's own subscriptions on known push services; prunes the
 * ones the push service says are gone. Endpoints anywhere else are skipped, not contacted. */
async function sendToSubscriptions(
  supabase: SupabaseClient,
  userId: string,
  subs: Subscription[],
  payload: Notice,
): Promise<SendResult> {
  const server = await appServer()
  const own = subs.filter((sub) => sub.user_id === userId) // defence in depth: never deliver across users
  // SEC-2: the endpoint is user-supplied; POST only to real push services (no SSRF via `test`).
  const deliverable = own.filter((sub) => isKnownPushEndpoint(sub.endpoint))
  const skippedEndpoints = own.length - deliverable.length
  if (skippedEndpoints > 0) {
    const hosts = own.filter((sub) => !isKnownPushEndpoint(sub.endpoint)).map((sub) => endpointHost(sub.endpoint))
    console.warn(`notify: user ${userId}: skipped ${skippedEndpoints} endpoint(s) not on a known push service: ${hosts.join(', ')}`)
  }
  let sent = 0
  let pruned = 0
  for (const sub of deliverable) {
    try {
      const subscriber = server.subscribe({ endpoint: sub.endpoint, keys: sub.keys })
      await subscriber.pushTextMessage(JSON.stringify(payload), {})
      sent++
    } catch (e) {
      // @negrel/webpush (0.5.0, subscriber.ts) throws PushMessageError for any non-2xx reply, with
      // the push service's Response on `.response`; the error has no `.status` of its own.
      // 404/410 = this subscription is gone for good, so drop that one row: by id, and only if it
      // belongs to the user this send is for (FIX-0: one user's run never touches another's rows).
      const status = e instanceof webpush.PushMessageError ? e.response.status : undefined
      if (status === 404 || status === 410) {
        const { error } = await supabase.from('push_subscriptions').delete().eq('id', sub.id).eq('user_id', userId)
        if (error) {
          console.error(`notify: user ${userId}: could not prune a gone subscription on ${endpointHost(sub.endpoint)}`, error)
        } else {
          pruned++
        }
      }
    }
  }
  return { attempted: deliverable.length, sent, pruned, skipped_endpoints: skippedEndpoints }
}

type UserResult = { user_id: string; skipped: boolean; failed?: true } & SendResult

/** pg_cron path: every user with a push device gets their own payload on their own devices.
 * `scheduled` (the 15-minute digest/nudge jobs, 0045): only users whose own reminder time is due on
 * this tick. Without it (a manual service-role call) the time is ignored; an off reminder stays off. */
async function runForAllUsers(req: Request, kind: NotifyKind, scheduled: boolean): Promise<Response> {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const clock = runClock()

  const { data: subRows, error: subError } = await supabase
    .from('push_subscriptions')
    .select('id, user_id, endpoint, keys')
  if (subError) throw subError
  const subsByUser = new Map<string, Subscription[]>()
  for (const sub of (subRows ?? []) as Subscription[]) {
    const list = subsByUser.get(sub.user_id) ?? []
    list.push(sub)
    subsByUser.set(sub.user_id, list)
  }

  // task_reminder also has side effects (reminder_sent + a `task.reminder_sent` activity row the
  // in-app Activity feed shows). Before FIX-0 those applied to every due reminder, device or not —
  // so owners of due reminders are included even when they have no push device.
  const userIds = new Set(subsByUser.keys())
  if (kind === 'task_reminder') {
    const { data: dueOwners } = await supabase
      .from('tasks')
      .select('user_id')
      .eq('status', 'todo')
      .is('deleted_at', null) // a task in Trash never reminds
      .eq('paused', false) // nor a paused series (Perennials ‖) until it's resumed
      .or(reminderDue(clock))
    for (const row of dueOwners ?? []) userIds.add(row.user_id as string)
  }
  // routine: only the push users who have a routine with a reminder time at all.
  if (kind === 'routine') {
    // ponytail: one read of every reminding routine's owner (PostgREST caps it at 1000 rows); a
    // per-tick window query needs each user's zone in SQL — add it past a few hundred such users.
    const { data: owners, error } = await supabase.from('routines').select('user_id').eq('active', true).not('clock_time', 'is', null)
    if (error) throw error
    const reminding = new Set((owners ?? []).map((r) => r.user_id as string))
    for (const id of userIds) if (!reminding.has(id)) userIds.delete(id)
  }
  // event_reminder: only the push users with an event that reminds (0077). ponytail: the same one
  // read as routine's above, capped at 1000 rows by PostgREST — a window query past that.
  if (kind === 'event_reminder') {
    const [own, subscribed] = await Promise.all([
      supabase.from('calendar_events').select('user_id').not('remind_min', 'is', null).eq('source', 'native').is('deleted_at', null),
      // 0094: a subscribed event reminds too — only the next day's, as the read above
      supabase.from('calendar_events').select('user_id').not('remind_min', 'is', null).eq('source', 'ics').is('deleted_at', null)
        .gte('starts_at', clock.reminderWindowStart).lte('starts_at', new Date(clock.now.getTime() + 1441 * 60_000).toISOString()),
    ])
    if (own.error) throw own.error
    if (subscribed.error) throw subscribed.error
    const reminding = new Set([...(own.data ?? []), ...(subscribed.data ?? [])].map((r) => r.user_id as string))
    for (const id of userIds) if (!reminding.has(id)) userIds.delete(id)
  }

  // Settings › Notifications (app_settings, 0045 + 0048). A failed read sends nothing: better one
  // missed digest than every user getting one on every tick (a reminder retries on the next sweep).
  const prefsByUser = new Map<string, UserPrefs>()
  if (userIds.size > 0) {
    const { data: rows, error } = await supabase
      .from('app_settings')
      .select('*')
      // ponytail: one IN list in the URL (~37 chars a user); chunk it past a few hundred push users.
      .in('user_id', [...userIds])
    if (error) throw error
    for (const r of (rows ?? []) as UserPrefs[]) prefsByUser.set(r.user_id, r)
  }
  if (kind === 'morning_digest' || kind === 'evening_nudge') {
    for (const id of userIds) {
      const s = prefsByUser.get(id)
      if (!(scheduled ? ritualDue(kind, s, clock.now, userZone(s?.timezone)) : ritualOn(kind, s))) userIds.delete(id)
    }
  }
  // weekly_review (0095): on the review day at its time (18:00 when it has none), unless switched off.
  if (kind === 'weekly_review') {
    for (const id of userIds) {
      const s = prefsByUser.get(id)
      if (!(scheduled ? weeklyReviewDue(s, clock.now, userZone(s?.timezone)) : kindOn('weekly_review', s))) userIds.delete(id)
    }
  }
  // birthday: off until the user turns it on (12i), then on the tick that is 08:00 on their clock.
  if (kind === 'birthday') {
    for (const id of userIds) {
      const s = prefsByUser.get(id)
      if (!kindOn('birthday', s) || (scheduled && !birthdayDue(clock.now, userZone(s?.timezone)))) userIds.delete(id)
    }
  }

  let sent = 0
  let pruned = 0
  let skippedEndpoints = 0
  const users: UserResult[] = []
  for (const userId of userIds) {
    // One user's bad row or failed query must not cost every other user their notification.
    try {
      const prefs = prefsByUser.get(userId)
      const built = await buildPayload(supabase, kind, userId, clock, prefs)
      const payloads = [built ?? []].flat().flatMap((n) => deliver(n, prefs, clock.now, userZone(prefs?.timezone)) ?? [])
      const subs = subsByUser.get(userId) ?? []
      if (payloads.length === 0 || subs.length === 0) {
        users.push({ user_id: userId, skipped: true, attempted: 0, sent: 0, pruned: 0, skipped_endpoints: 0 })
        continue
      }
      const result: SendResult = { attempted: 0, sent: 0, pruned: 0, skipped_endpoints: 0 }
      for (const payload of payloads) {
        const r = await sendToSubscriptions(supabase, userId, subs, payload)
        result.attempted += r.attempted
        result.sent += r.sent
        result.pruned += r.pruned
        result.skipped_endpoints = r.skipped_endpoints // the same devices each time
      }
      sent += result.sent
      pruned += result.pruned
      skippedEndpoints += result.skipped_endpoints
      users.push({ user_id: userId, skipped: false, ...result })
    } catch (e) {
      console.error(`notify ${kind}: user ${userId} failed`, e)
      users.push({ user_id: userId, skipped: false, failed: true, attempted: 0, sent: 0, pruned: 0, skipped_endpoints: 0 })
    }
  }

  // Counts only — never payload content — so the pg_net response log holds no personal data.
  return jsonResponse(req, {
    sent,
    pruned,
    skipped: users.every((u) => u.skipped),
    skipped_endpoints: skippedEndpoints,
    users,
  })
}

/** capture-image's call when a page is read to the end: that capture's owner only. The read may
 * finish after the phone left (capture-image keeps it going), so the push is how a closed app hears
 * it; the service worker drops it while a window of the app is focused (the results are on screen). */
async function runPaperReady(req: Request, captureId: string): Promise<Response> {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const clock = runClock()
  const { data: c, error } = await supabase.from('captures').select('id, user_id, status, title, items').eq('id', captureId).maybeSingle()
  if (error) throw error
  if (!c || c.status !== 'done') return jsonResponse(req, { sent: 0, skipped: true })
  const userId = c.user_id as string
  const [settings, subs] = await Promise.all([
    supabase.from('app_settings').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('push_subscriptions').select('id, user_id, endpoint, keys').eq('user_id', userId),
  ])
  if (settings.error || subs.error) throw settings.error ?? subs.error
  const prefs = (settings.data ?? undefined) as UserPrefs | undefined
  const capture = { id: c.id as string, title: c.title as string | null, items: (c.items ?? []) as { confidence: number }[] }
  const payload = deliver(paperReadyNotice(capture, prefs), prefs, clock.now, userZone(prefs?.timezone))
  if (!payload) return jsonResponse(req, { sent: 0, skipped: true })
  await logNotice(supabase, userId, paperReadyNotice(capture, NAMES(prefs)), { capture_id: capture.id })
  const result = await sendToSubscriptions(supabase, userId, (subs.data ?? []) as Subscription[], payload)
  return jsonResponse(req, { ...result, skipped: false })
}

/** pg_cron, hourly (0083): the Terms of Use / Privacy Policy changed (_shared/legal.ts). Each person who
 * hasn't agreed to the current versions and hasn't been told under this key gets one Activity row (the
 * in-app notice, and the "told" mark — written first, so a failed push is never retried into a second
 * one) and a push on their own devices. Paused notifications: nothing yet, the next run tries again. */
async function runTerms(req: Request): Promise<Response> {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const clock = runClock()
  const { data: targets, error } = await supabase.rpc('terms_notice_targets', { p_terms: TERMS_VERSION, p_privacy: PRIVACY_VERSION, p_key: LEGAL_KEY })
  if (error) throw error
  const ids = ((targets ?? []) as { user_id: string }[]).map((t) => t.user_id)
  if (ids.length === 0) return jsonResponse(req, { told: 0, sent: 0 })
  const [settings, subs] = await Promise.all([
    supabase.from('app_settings').select('*').in('user_id', ids),
    supabase.from('push_subscriptions').select('id, user_id, endpoint, keys').in('user_id', ids),
  ])
  if (settings.error || subs.error) throw settings.error ?? subs.error
  const prefsByUser = new Map(((settings.data ?? []) as UserPrefs[]).map((p) => [p.user_id, p]))
  let told = 0
  let sent = 0
  for (const userId of ids) {
    try {
      const prefs = prefsByUser.get(userId)
      const payload = deliver(termsNotice(), prefs, clock.now, userZone(prefs?.timezone))
      if (!payload) continue
      const failed = await logNotice(supabase, userId, termsNotice(), { version: LEGAL_KEY })
      if (failed) throw failed // no mark, no push: the next run tries again
      told++
      const mine = ((subs.data ?? []) as Subscription[]).filter((s) => s.user_id === userId)
      if (mine.length) sent += (await sendToSubscriptions(supabase, userId, mine, payload)).sent
    } catch (e) {
      console.error(`notify terms: user ${userId} failed`, e)
    }
  }
  // Counts only, never who — the pg_net response log holds no personal data.
  return jsonResponse(req, { told, sent })
}

/** pg_cron, every 5 minutes (0103): partner notices that are due (`Reem added Dinner, Fri 8 PM`). The server already masked each payload to the
 * viewer's level, held it through their quiet hours and folded a 5-minute burst into one; this only words it (copy.ts shareNotice) and sends
 * ONE push per recipient per person on the recipient's own devices. A paused notification stays due and goes on a later tick; a notice with
 * no device is simply marked sent (the in-app strip still has it). */
async function runShareNotices(req: Request): Promise<Response> {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const clock = runClock()
  const { data: due, error } = await supabase.rpc('share_notices_due', { p_limit: 500 })
  if (error) throw error
  type Due = ShareNoticeRow & { id: string; recipient_id: string; actor_id: string }
  const rows = (due ?? []) as Due[]
  if (rows.length === 0) return jsonResponse(req, { told: 0, sent: 0 })
  const ids = [...new Set(rows.map((r) => r.recipient_id))]
  const [settings, subs] = await Promise.all([
    supabase.from('app_settings').select('*').in('user_id', ids),
    supabase.from('push_subscriptions').select('id, user_id, endpoint, keys').in('user_id', ids),
  ])
  if (settings.error || subs.error) throw settings.error ?? subs.error
  const prefsByUser = new Map(((settings.data ?? []) as UserPrefs[]).map((p) => [p.user_id, p]))
  let told = 0
  let sent = 0
  for (const userId of ids) {
    try {
      const prefs = prefsByUser.get(userId)
      const zone = userZone(prefs?.timezone)
      const mine = ((subs.data ?? []) as Subscription[]).filter((s) => s.user_id === userId)
      const byActor = new Map<string, Due[]>()
      for (const r of rows.filter((x) => x.recipient_id === userId)) byActor.set(r.actor_id, [...(byActor.get(r.actor_id) ?? []), r])
      for (const [actorId, group] of byActor) {
        const payload = deliver(shareNotice(group, actorId, prefs, zone), prefs, clock.now, zone)
        if (!payload) continue // paused: still due on the next tick
        if (mine.length) sent += (await sendToSubscriptions(supabase, userId, mine, payload)).sent
        const { error: markError } = await supabase.rpc('share_notices_pushed', { p_ids: group.map((r) => r.id) })
        if (markError) throw markError
        told++
      }
    } catch (e) {
      console.error(`notify share_notice: user ${userId} failed`, e)
    }
  }
  // Counts only, never who or what - the pg_net response log holds no personal data.
  return jsonResponse(req, { told, sent })
}

/** Signed-in user path: a test push to the caller's own devices, nothing else. */
async function runTestForUser(req: Request, userId: string, token: string): Promise<Response> {
  // Runs as the user (RLS applies) — the service-role key is not needed for this path at all.
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('id, user_id, endpoint, keys')
    .eq('user_id', userId)
  if (error) throw error
  const payload = testNotice()
  const result = await sendToSubscriptions(supabase, userId, (subs ?? []) as Subscription[], payload)
  // `sent`/`pruned` at the top level are what Settings' "send test" reads (notifications/api.ts).
  return jsonResponse(req, { ...result, users: [{ user_id: userId, skipped: false, ...result }] })
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  // Resolve the caller before reading the body or touching the DB.
  const serviceRole = await isServiceRole(req)
  let userId: string | null = null
  let token = ''
  if (!serviceRole) {
    const auth = await requireUser(req)
    if (auth instanceof Response) return auth
    userId = auth.user.id
    token = auth.token
  }

  try {
    const { kind, scheduled, capture_id } = (await req.json()) as { kind: NotifyKind | 'paper_ready' | 'terms' | 'share_notice'; scheduled?: boolean; capture_id?: unknown }

    if (!serviceRole) {
      // Digests, nudges, reminders and sweeps are cron-only; a user may only test their own devices.
      if (kind !== 'test') return jsonResponse(req, { error: 'forbidden' }, 403)
      return await runTestForUser(req, userId!, token)
    }

    if (kind === 'paper_ready') {
      if (typeof capture_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(capture_id)) return jsonResponse(req, { error: 'bad_request' }, 400)
      return await runPaperReady(req, capture_id)
    }
    if (kind === 'terms') return await runTerms(req)
    if (kind === 'share_notice') return await runShareNotices(req)
    if (!KINDS.includes(kind)) return jsonResponse(req, { error: 'unknown kind' }, 400)
    return await runForAllUsers(req, kind as NotifyKind, scheduled === true)
  } catch (e) {
    // Details stay in the function log; callers get a stable code, never upstream or stack text.
    console.error('notify:', e)
    return jsonResponse(req, { error: 'bad_request' }, 400)
  }
})
