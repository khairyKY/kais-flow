// Desktop widgets (Rainmeter skins; docs/log/2026-10-29-*-widget-feed-handoff.md has the JSON for skin builders):
// today's plan for the owner of a Widget link — a token in the URL, made in Settings → Windows desktop
// (widget_links, migration 0090; only its SHA-256 is stored). Deployed with verify_jwt = false (config.toml):
// the token is not a JWT, the token IS the auth. It replaces kais-flow-export.ps1, which held the service-role key.
//
//   GET  /functions/v1/widget?t=<token>[&names=0]     today's feed (./feed.ts), Cache-Control max-age=30
//   POST /functions/v1/widget?t=<token>&tick=<task>   completes an open task — only on a link with "Allow
//                                                      ticking" (403 read_only otherwise); the app's / MCP's own
//                                                      completeTask, so a repeat spawns its next round and
//                                                      activity_log gets task.completed with source 'widget'
//
// A bad or revoked token is 401 {"error":"unauthorized"}; past HOURLY_LIMIT calls an hour, 429.
// Every request is one transaction on the database connection, mcp/index.ts's pattern: the link is looked
// up and counted as the table owner, then the transaction switches to role `authenticated` with the
// owner's uid (mcp/store.ts asUser), so every row read or written below is theirs by RLS. Nothing runs
// as the service role and no key is ever in a response.
import { userZone } from '../_shared/zone.ts'
import { expandSeries } from '../_shared/series.ts'
import { asUser, nextOccurrence, ruleBetween, sql, store, type Tx } from '../mcp/store.ts'
import { completeTask, dayWindow, isUuid, openTask, ToolInputError, type TaskRow, type ToolContext } from '../mcp/tools.ts'
import { buildFeed, HOURLY_LIMIT, type ClassroomTask, type FeedEvent } from './feed.ts'

const TOKEN = /^kf_w_[A-Za-z0-9_-]{43}$/

const json = (body: unknown, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache } })

async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string))

async function feed(tx: Tx, canTick: boolean, names: boolean, now: Date) {
  const s = store(tx, new Set())
  const zone = userZone(await s.timezone())
  const { start, end } = dayWindow(now, zone)
  const open = await s.dayTasks(start.toISOString(), end.toISOString())
  const doneToday = await s.doneTasks(start.toISOString(), end.toISOString())
  const classroom = await tx`
    select id, title, status, completed_at, duration_min, due_at, scheduled_start, slot_id, slot_date, top3, snoozed_until
    from tasks
    where external_ref->>'source' = 'classroom' and status = 'todo' and deleted_at is null and not someday and not paused
      and (top3 or (due_at >= ${start.toISOString()}::timestamptz and due_at < ${end.toISOString()}::timestamptz)
        or (scheduled_start >= ${start.toISOString()}::timestamptz and scheduled_start < ${end.toISOString()}::timestamptz))`
  // The calendar as the app draws it (Google-synced events too: this is the owner's own desktop), repeats expanded.
  const rows = await tx`
    select e.id, e.title, e.starts_at, e.ends_at, e.all_day, e.task_id, e.type, e.color, e.busy, e.recurrence_rule, e.recurrence_exdates,
      (t.deleted_at is not null or t.someday or t.paused or t.status = 'cancelled') as parked,
      (t.status = 'done' or t.completed_at is not null) as task_done, t.external_ref->>'source' = 'classroom' as classroom
    from calendar_events e left join tasks t on t.id = e.task_id
    where e.deleted_at is null and e.starts_at < ${end.toISOString()}::timestamptz and (e.ends_at > ${start.toISOString()}::timestamptz or e.recurrence_rule is not null)
    order by (e.recurrence_rule is not null), e.starts_at, e.id
    limit 300`
  const events = expandSeries(rows.map((e) => ({ ...e, starts_at: iso(e.starts_at), ends_at: iso(e.ends_at) }) as FeedEvent & { recurrence_rule: string | null }), start, end, zone, ruleBetween)
  const classroomTasks = classroom.map((t) => ({
    ...t, due_at: t.due_at && iso(t.due_at), scheduled_start: t.scheduled_start && iso(t.scheduled_start),
    slot_date: t.slot_date && iso(t.slot_date).slice(0, 10), snoozed_until: t.snoozed_until && iso(t.snoozed_until),
  }) as ClassroomTask)
  return buildFeed({ now, zone, open, doneToday, events, classroom: classroomTasks, names, canTick })
}

async function tick(tx: Tx, taskId: string, now: Date) {
  const s = store(tx, new Set())
  const ctx: ToolContext = { store: s, zone: userZone(await s.timezone()), now, nextOccurrence, ruleBetween, scopes: new Set(), source: 'widget' }
  const { done, next } = await completeTask(ctx, await openTask(ctx, taskId))
  return { done: done.id, next: next?.id ?? null }
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const token = url.searchParams.get('t') ?? ''
  const tickId = url.searchParams.get('tick')
  const isTick = req.method === 'POST' && tickId !== null
  if (req.method !== 'GET' && !isTick) return json({ error: 'method' }, 405)
  if (!TOKEN.test(token)) return json({ error: 'unauthorized' }, 401)
  if (isTick && !isUuid(tickId!)) return json({ error: 'bad_task' }, 400)
  const hash = await sha256Hex(token)
  const now = new Date()
  try {
    return await sql.begin(async (tx) => {
      // As the table owner, before the switch: the link, and this call counted against its hour.
      const [l] = await tx`
        update widget_links set calls = case when calls_hour = date_trunc('hour', now()) then calls + 1 else 1 end,
          calls_hour = date_trunc('hour', now()), last_used_at = now()
        where token_hash = ${hash}::text and revoked_at is null
        returning user_id, can_tick, calls`
      if (!l) return json({ error: 'unauthorized' }, 401)
      if ((l.calls as number) > HOURLY_LIMIT) return json({ error: 'rate_limited' }, 429) // the count still commits
      if (isTick && !l.can_tick) return json({ error: 'read_only' }, 403)
      await asUser(tx, l.user_id as string)
      if (isTick) return json(await tick(tx, tickId!, now))
      return json(await feed(tx, !!l.can_tick, url.searchParams.get('names') !== '0', now), 200, 'max-age=30')
    }) as Response
  } catch (e) {
    // A task that isn't there (or not this user's — RLS) or isn't open any more: the tool's own refusal.
    if (e instanceof ToolInputError) return json({ error: 'not_open', message: e.message }, 409)
    console.error('widget:', e)
    return json({ error: 'server' }, 500)
  }
})
