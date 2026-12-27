// Paper capture v1: one photographed page → proposed lines (a vision model through _shared/llm.ts, structured JSON).
//
//   POST { capture_id, paths: ['<uid>/<capture_id>/0.jpg', …], page: 0, projects?: ['OS', …] }
//     200 { status, pages_read, title, items, drawings } the row after this page
//     429 { error: 'daily_limit' }                       15 pages today (AI_DAILY_LIMIT_VISION); photo kept
//     503 { error: 'rate_limited' }                      the AI is busy after retries; the app reads it later
//   POST { action: 'sweep' } (service role, pg_cron hourly — migration 0049): delete expired photos,
//     and journal photos whose entry row is gone (./journal.ts).
//
// The app uploads the resized pages to the private `captures` bucket first, then asks for each page in
// turn (its reading screen ticks them off). Cloudflare gets the photo itself, Groq a short-lived signed
// URL. Photos of notes are personal: only those two (no training, nothing kept).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@^4'
import { isServiceRole, requireUser } from '../_shared/auth.ts'
import { errorKind } from '../_shared/groqLog.ts'
import { corsHeadersFor, jsonResponse } from '../_shared/cors.ts'
import { base64, complete, jsonAnswer, providers } from '../_shared/llm.ts'
import { dailyLimitResponse, takeAiAllowance } from '../_shared/quota.ts'
import { afterPage, buildPrompt, MAX_PAGES, normaliseRead, ownsPath, retryDelayMs, type PageDrawing, type PageLine } from './read.ts'
import { goneEntries, idFolders, photosToSweep, type Listed } from './journal.ts'

const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})
const BUCKET = 'captures'

const ReadBody = z.object({
  capture_id: z.string().uuid(),
  paths: z.array(z.string().max(200)).min(1).max(MAX_PAGES),
  page: z.number().int().min(0).max(MAX_PAGES - 1),
  projects: z.array(z.string().max(80)).max(60).optional(),
  // When the photo was taken (a page saved offline is read later): the app reads "tomorrow" from then.
  taken_at: z.string().datetime({ offset: true }).optional(),
})

class RateLimited extends Error {}

/** The photo as a data: URL. */
async function photo(path: string): Promise<string> {
  const { data, error } = await service.storage.from(BUCKET).download(path)
  if (error) throw error
  return `data:${data.type || 'image/jpeg'};base64,${base64(new Uint8Array(await data.arrayBuffer()))}`
}

/** Everyone is asked once; after that only Groq is retried, on its own retry-after (a 429 or a 5xx). */
async function readPage(path: string, signedUrl: string, projects: string[], userToken: string): Promise<unknown> {
  let list = providers('vision', (k) => Deno.env.get(k), userToken)
  for (let attempt = 1; ; attempt++) {
    const got = await complete(
      list,
      async (p) => ({
        messages: [
          { role: 'system', content: buildPrompt(projects) },
          { role: 'user', content: [{ type: 'text', text: 'Read this page.' }, { type: 'image_url', image_url: { url: p.name === 'cloudflare' ? await photo(path) : signedUrl } }] },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.2,
        max_completion_tokens: 2048,
      }),
      jsonAnswer,
    )
    if (got.ok) return got.value
    const wait = got.status === 429 || got.status >= 500 ? retryDelayMs(attempt, got.retryAfter) : null
    list = list.filter((p) => p.name === 'groq')
    if (wait === null || !list.length) {
      if (got.status === 429) throw new RateLimited()
      throw new Error(`ai ${got.status}`)
    }
    await new Promise((r) => setTimeout(r, wait))
  }
}

interface CaptureRow {
  id: string
  user_id: string
  pages: number
  pages_read: number
  status: string
  title: string | null
  items: PageLine[]
  drawings: PageDrawing[]
}

async function read(req: Request, userId: string, userToken: string): Promise<Response> {
  const parsed = ReadBody.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonResponse(req, { error: 'bad_request' }, 400)
  const { capture_id, paths, page, projects = [], taken_at } = parsed.data
  const taken = taken_at ? Date.parse(taken_at) : NaN
  const createdAt = taken <= Date.now() && taken > Date.now() - 30 * 86_400_000 ? new Date(taken).toISOString() : undefined
  if (page >= paths.length || !paths.every((p) => ownsPath(p, userId, capture_id))) return jsonResponse(req, { error: 'bad_request' }, 400)

  // First page creates the row; a retry or the next page finds it.
  const { error: insertError } = await service
    .from('captures')
    .upsert(
      { id: capture_id, user_id: userId, storage_paths: paths, pages: paths.length, status: 'reading', ...(createdAt ? { created_at: createdAt } : {}) },
      { onConflict: 'id', ignoreDuplicates: true },
    )
  if (insertError) throw insertError
  const { data: row, error } = await service.from('captures').select('id, user_id, pages, pages_read, status, title, items, drawings').eq('id', capture_id).single<CaptureRow>()
  if (error) throw error
  if (row.user_id !== userId) return jsonResponse(req, { error: 'not_found' }, 404)
  const answer = (r: CaptureRow) => jsonResponse(req, { status: r.status, pages_read: r.pages_read, title: r.title, items: r.items, drawings: r.drawings })
  if (page < row.pages_read) return answer(row) // read already — the same answer again, no AI call

  const update = (patch: Record<string, unknown>) => service.from('captures').update(patch).eq('id', capture_id)

  // One count per page, before the AI: past 15 today the photo waits for tomorrow.
  const allowance = await takeAiAllowance(userId, 'vision')
  if (allowance === 'over') {
    await update({ status: 'queued', error: 'daily_limit' })
    return dailyLimitResponse(req)
  }
  // Fails closed, like speech-to-text: an image is the costliest call, and the page simply waits.
  if (allowance === 'unavailable') return jsonResponse(req, { error: 'rate_limited' }, 503)

  const { data: signed, error: signError } = await service.storage.from(BUCKET).createSignedUrl(paths[page], 300)
  if (signError || !signed) throw signError ?? new Error('no signed url')

  let raw: unknown
  try {
    raw = await readPage(paths[page], signed.signedUrl, projects, userToken)
  } catch (e) {
    const limited = e instanceof RateLimited
    console.error('capture-image: read failed', limited ? 'rate limited' : e instanceof Error ? e.message : errorKind(e))
    // Rate-limited: queued, the app tries again in a while. Anything else: failed, with Try again.
    await update({ status: limited ? 'queued' : 'failed', error: limited ? 'rate_limited' : 'upstream' })
    return jsonResponse(req, { error: limited ? 'rate_limited' : 'upstream_failed' }, limited ? 503 : 502)
  }

  const pageRead = normaliseRead(raw, page)
  const next = afterPage(row, page, pageRead)
  const patch = { ...next, ...(page === 0 && pageRead.title ? { title: pageRead.title } : {}) }
  const { error: saveError } = await update(patch)
  if (saveError) throw saveError
  // Read to the end: "Your page is read — N things" (Tray and Notifications 12k) through notify, which
  // pushes to this user's devices and keeps it in the history — so a phone that left mid-read hears it.
  if (patch.status === 'done' && row.status !== 'done') {
    const told = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/notify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'paper_ready', capture_id }),
    })
      .then((r) => r.body?.cancel())
      .catch((e) => console.error('capture-image: paper_ready notice', e))
    ;(globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(told)
  }
  return answer({ ...row, ...patch })
}

/** pg_cron, hourly: photos past `expires_at` leave Storage; the row (and its read) stays. */
async function sweep(req: Request): Promise<Response> {
  const { data, error } = await service
    .from('captures')
    .select('id, storage_paths')
    .lt('expires_at', new Date().toISOString())
    .is('photos_deleted_at', null)
    .order('expires_at')
    .limit(200)
  if (error) throw error
  let photos = 0
  for (const row of data ?? []) {
    if (row.storage_paths.length) {
      const { error: removeError } = await service.storage.from(BUCKET).remove(row.storage_paths)
      if (removeError) {
        console.error('capture-image sweep: remove', row.id, removeError)
        continue
      }
      photos += row.storage_paths.length
    }
    await service.from('captures').update({ photos_deleted_at: new Date().toISOString(), storage_paths: [] }).eq('id', row.id)
  }
  let journal = 0
  try {
    journal = await sweepJournal()
  } catch (e) {
    console.error('capture-image sweep: journal', e)
  }
  return jsonResponse(req, { captures: data?.length ?? 0, photos, journal_photos: journal })
}

/** Everything listed under `prefix` in the journal bucket, a page at a time. */
async function listJournal(prefix: string): Promise<Listed[]> {
  const out: Listed[] = []
  for (;;) {
    const { data, error } = await service.storage.from('journal').list(prefix, { limit: 1000, offset: out.length })
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

/** Journal photos whose entry row is gone (the rules are in ./journal.ts). Any error stops it, so
 * nothing is deleted on a partial answer. */
async function sweepJournal(): Promise<number> {
  const now = Date.now()
  let removed = 0
  for (const uid of idFolders(await listJournal(''))) {
    const entries = idFolders(await listJournal(uid))
    const rows: { id: string; user_id: string }[] = []
    // 100 ids a query, trashed rows included: far under PostgREST's row cap, so a short answer can
    // never pass for a deleted entry.
    for (let i = 0; i < entries.length; i += 100) {
      const { data, error } = await service.from('journal_entries').select('id, user_id').eq('user_id', uid).in('id', entries.slice(i, i + 100))
      if (error) throw error
      rows.push(...data)
    }
    for (const entry of goneEntries(uid, entries, rows)) {
      const paths = photosToSweep(uid, entry, await listJournal(`${uid}/${entry}`), now)
      if (!paths.length) continue
      const { error } = await service.storage.from('journal').remove(paths)
      if (error) throw error
      removed += paths.length
    }
  }
  return removed
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeadersFor(req) })
  try {
    if (await isServiceRole(req)) {
      const body = await req.clone().json().catch(() => null)
      if (body?.action === 'sweep') return await sweep(req)
      return jsonResponse(req, { error: 'bad_request' }, 400)
    }
    const auth = await requireUser(req)
    if (auth instanceof Response) return auth
    const work = read(req, auth.user.id, auth.token)
    // Keeps the read going if the phone leaves mid-page (you can leave — the row says when it's done).
    ;(globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(work.catch(() => {}))
    return await work
  } catch (e) {
    // Details stay in the function log; callers get a stable code, never upstream or stack text.
    console.error('capture-image:', errorKind(e))
    return jsonResponse(req, { error: 'server_error' }, 500)
  }
})
