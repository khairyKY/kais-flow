// phone-tap-hold (Kai 2027-01-01: "the hold on the event opens it and the tap checks it off, even if you didn't press the
// check mark", iPhone and Android). Real touches on a phone's calendar blocks, made-up data, a mocked backend.
//   node verify.mjs [baseUrl] [playwright-core path]     PROBE=1 prints what every point does instead of checking
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const BASE = process.argv[2] ?? 'http://localhost:5320'
const PW = process.argv[3] ?? 'D:/Installations/Dev-Environment/npm-global/node_modules/openclaw/node_modules/playwright-core/index.mjs'
const { chromium } = await import(pathToFileURL(PW).href)
const results = []
const check = (name, ok, detail = '') => {
  results.push(!!ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ' — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── session ──
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const UID = '00000000-0000-4000-8000-00000000cc11'
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp: 4102444800 })}.x`
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const session = { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }

// ── the days ──
const DAY = 21
const cairo = (hhmm, day = DAY) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(2026, 9, day, h - 3, m))
}
const iso = (hhmm, day) => cairo(hhmm, day).toISOString()
const NOW = '12:09'
const CREATED = iso('07:00', 1)
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const eid = (n) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PID = 'b0000000-0000-4000-8000-000000000001'
const task = (n, title, over = {}) => ({
  id: id(n), title, user_id: UID, project_id: null, domain_id: null, area_id: null, notes: null, status: 'todo', due_at: null, scheduled_start: null,
  scheduled_end: null, top3: false, top3_rank: null, snoozed_until: null, recurrence_rule: null, labels: [], priority: null, duration_min: null, someday: false,
  reminder_at: null, reminder_sent: false, completed_at: null, paused: false, milestone_id: null, deleted_at: null, parent_task_id: null,
  slot_id: null, slot_date: null, created_at: CREATED, updated_at: CREATED, ...over,
})
const ev = (n, title, from, to, day, taskN = null, type, over = {}) => ({
  id: eid(n), user_id: UID, title, starts_at: iso(from, day), ends_at: iso(to, day), all_day: false, task_id: taskN ? id(taskN) : null, source: 'native',
  gcal_id: null, gcal_etag: null, busy: true, type: type ?? (taskN ? 'task' : 'event'), color: null, recurrence_rule: null, recurrence_exdates: [], series_id: null,
  project_id: null, deleted_at: null, created_at: CREATED, updated_at: CREATED, ...over,
})
const sched = (from, to, day = DAY) => ({ scheduled_start: iso(from, day), scheduled_end: iso(to, day), due_at: iso(from, day) })
const TYRE = 2, WATER = 5, WATER_PREV = 11
const DENTIST = 3, TYRE_B = 2, WATER_B = 6, ADMIN = 30, GOOGLE = 50, STANDUP = 40
const WEEKLY = 'FREQ=WEEKLY'
const TASKS = [
  task(TYRE, 'Call the tyre supplier', { ...sched('09:30', '10:30'), duration_min: 60 }),
  task(WATER, 'Water the plants', { ...sched('14:00', '15:00'), duration_min: 60, recurrence_rule: WEEKLY }),
  task(61, 'Pay the rent', { slot_id: eid(60), slot_date: '2026-10-21', ...sched('11:30', '13:30'), duration_min: 30 }),
  task(62, 'Book the train', { slot_id: eid(60), slot_date: '2026-10-21', ...sched('11:30', '13:30'), duration_min: 30 }),
  task(70, 'Quick call', { ...sched('15:30', '15:45'), duration_min: 15 }),
  // last week's round, done — "All" reaches it, "This" / "Following" never do
  task(WATER_PREV, 'Water the plants', { due_at: iso('14:00', 14), status: 'done', completed_at: iso('14:20', 14), recurrence_rule: WEEKLY }),
]
const EVENTS = [
  ev(TYRE_B, 'Call the tyre supplier', '09:30', '10:30', DAY, TYRE),
  ev(DENTIST, 'Dentist', '10:30', '11:15', DAY),
  ev(WATER_B, 'Water the plants', '14:00', '15:00', DAY, WATER),
  ev(70, 'Quick call', '15:30', '15:45', DAY, 70),
  ev(60, 'Errands', '11:30', '13:30', DAY, null, 'time_block'),
  ev(ADMIN, 'Admin', '13:30', '15:00', 23, null, 'time_block'),
  ev(GOOGLE, 'Dhuhr', '16:00', '16:30', 22, null, 'event', { source: 'gcal', gcal_id: 'g1', external_ref: { source: 'gcal', id: 'p/g1', calendar: 'Prayer times', calendar_id: 'p' } }),
  // every day at 08:00 from Mon 19 Oct — the occurrence we act on is Thu 22's
  ev(STANDUP, 'Standup', '08:00', '08:30', 19, null, 'event', { recurrence_rule: 'FREQ=DAILY' }),
]
const PROJECT = { id: PID, user_id: UID, domain_id: null, name: 'Garden', type: 'standard', status: 'active', color: null, target_date: null, milestones: [], checklist: [], created_at: CREATED, updated_at: CREATED, deleted_at: null }
const SETTINGS = { id: 'a0000000-0000-4000-8000-000000000001', user_id: UID, onboarded_at: '2026-01-02T00:00:00Z', display_name: 'Demo', help_seen: ['hint:calendar'], calendar_day_count: 3, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const tables = () => structuredClone({ tasks: TASKS, calendar_events: EVENTS, inbox_items: [], projects: [PROJECT], domains: [], areas: [], app_settings: [SETTINGS], activity_log: [], consents: ['terms', 'privacy', 'sensitive'].map((document, i) => ({ id: id(900 + i), user_id: UID, document, version: '2099-01-01', accepted_at: CREATED })) })

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const desktop = { viewport: { width: 1280, height: 800 } }
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

async function open(route = '/calendar', o = {}) {
  const view = o.view ?? desktop
  const ctx = await browser.newContext({ ...view, deviceScaleFactor: 1, timezoneId: 'Africa/Cairo', locale: 'en-US' })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  await ctx.addInitScript(([sess, uid, now, scale]) => {
    if (scale) localStorage.setItem('kf_ui_scale', scale)
    localStorage.setItem('kf_theme', 'day'); localStorage.setItem('kf-download-bar-dismissed', '1'); localStorage.setItem('kf_undo_toasts', 'all') // these assert the toast wording (Settings → Undo toasts: All); quiet-undo has its own
    localStorage.setItem('sb-127-auth-token', sess)
    localStorage.setItem('kf.calRailFolded', '1')
    localStorage.setItem('kf.calPlanning', '0')
    localStorage.setItem('kf.calViewOptions', JSON.stringify({ hour24: true }))
    localStorage.setItem(`kf-whats-new:${uid}`, JSON.stringify({ seen: '99.0.0', notified: '99.0.0', checkedAt: now }))
  }, [JSON.stringify(session), UID, cairo(NOW).getTime(), o.scale ? String(o.scale) : null])
  const state = { rows: tables(), writes: [] }
  await ctx.route('http://127.0.0.1:9/**', async (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const table = url.pathname.replace('/rest/v1/', '')
    if (req.method() !== 'GET' && req.method() !== 'HEAD') {
      let body = null
      try { body = req.postDataJSON() } catch { body = req.postData() }
      state.writes.push({ method: req.method(), table, query: url.search, body })
      const rows = (state.rows[table] ??= [])
      if (req.method() === 'DELETE') {
        const gone = url.searchParams.get('id')?.replace(/^eq\./, '')
        state.rows[table] = rows.filter((x) => x.id !== gone)
      } else if (body && typeof body === 'object') {
        for (const row of Array.isArray(body) ? body : [body]) {
          const i = rows.findIndex((x) => x.id === row.id)
          if (i === -1) rows.push(row)
          else rows[i] = { ...rows[i], ...row }
        }
      }
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
    }
    if (url.pathname.startsWith('/auth/v1/user')) return r.fulfill({ json: user })
    const one = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object')
    const rows = state.rows[table] ?? []
    if (one) return rows.length ? r.fulfill({ json: rows[0] }).catch(() => {}) : r.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' } }).catch(() => {})
    return r.fulfill({ json: rows, headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` } }).catch(() => {})
  })
  const page = await ctx.newPage()
  await page.clock.install({ time: cairo(NOW) })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' })
  await sleep(1500)
  const cdp = view.hasTouch ? await ctx.newCDPSession(page) : null
  return { ctx, page, errors, state, cdp }
}


/** What one touch at (fx from the left, fy from the top, px inside the block) does: ticked · details · menu · moved · nothing. */
async function touch(kind, n, fx, fy, holdMs, dy = 0, view = '') {
  const { ctx, page, state, cdp, errors } = await open('/calendar', { view: phone })
  if (view) {
    await page.getByRole('button', { name: /view/i }).first().tap().catch(() => {})
    await sleep(300)
    await page.getByText(view, { exact: true }).last().tap()
    await sleep(700)
  }
  const el = page.locator(`.pc-block[data-id="${eid(n)}"]`).first()
  await el.scrollIntoViewIfNeeded()
  await sleep(300)
  const b = await el.boundingBox()
  const x = b.x + fx, y = b.y + fy
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await sleep(holdMs)
  for (let i = 1; dy && i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 10 }] })
    await sleep(25)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(1100)
  const taskId = EVENTS.find((e) => e.id === eid(n)).task_id
  const ticked = state.writes.some((w) => w.table === 'tasks' && JSON.stringify(w.body).includes('"done"'))
  const asks = await page.locator('.kf-scope-ask').count()
  const moved = state.writes.some((w) => w.table === 'calendar_events')
  const sheet = (await page.locator('[role="dialog"]').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 90)
  await page.screenshot({ path: `${process.env.SHOTS ?? 'D:/temp'}/tap-${kind}-${n}-${Math.round(fx)}-${Math.round(fy)}-${holdMs}.png` })
  await ctx.close()
  return { did: ticked ? 'ticked' : asks ? 'asks which' : moved ? 'moved' : sheet ? 'sheet' : 'nothing', sheet, w: Math.round(b.width), h: Math.round(b.height), taskId: !!taskId, errors: errors.length }
}

if (process.env.PROBE) {
  const jobs = []
  for (const n of [TYRE_B, WATER_B]) for (const [fx, fy] of [[3, 20], [19, 15], [32, 15], [41, 15], [60, 15], [20, 45]]) for (const ms of [60, 650]) jobs.push(['', n, fx, fy, ms])
  let i = 0
  await Promise.all(Array.from({ length: 5 }, async () => { while (i < jobs.length) { const k = i++; const [v, n, fx, fy, ms] = jobs[k]; const line = `${v || 'day'} block ${n} at ${fx},${fy} ${ms > 400 ? 'HOLD' : 'tap '} → ` + await touch('p', n, fx, fy, ms, 0, v).then((r) => `${r.did} (${r.w}×${r.h}) ${r.sheet}`, (e) => 'ERR ' + e.message.split('\n')[0]); console.log(line) } }))
}
else {
  const { ctx, page, state, cdp, errors } = await open('/calendar', { view: phone })
  const send = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  const at = async (sel, fx, fy) => { const b = await page.locator(sel).first().boundingBox(); return { x: b.x + fx, y: b.y + fy } }
  const press = async (p, ms, dy = 0) => {
    await send('touchStart', p); await sleep(ms)
    for (let i = 1; dy && i <= 12; i++) { await send('touchMove', { x: p.x, y: p.y + (dy * i) / 12 }); await sleep(25) }
    await send('touchEnd'); await sleep(900)
  }
  const sheets = () => page.locator('[role="dialog"]').count()
  const opened = () => page.locator('[role="dialog"]').first().waitFor({ timeout: 4000 }).then(() => true, () => false)
  const close = async () => { for (let i = 0; i < 4 && (await sheets()); i++) { await page.keyboard.press('Escape'); await sleep(450) } }
  const status = (n) => state.rows.tasks.find((t) => t.id === id(n)).status
  const evs = () => state.writes.filter((w) => w.table === 'calendar_events').length
  const block = (n) => `.pc-block[data-id="${eid(n)}"]`
  const gotIt = page.getByRole('button', { name: 'Got it' })
  if (await gotIt.count()) { await gotIt.first().tap(); await sleep(400) }

  await press(await at(block(TYRE_B), 45, 15), 60)
  check('a tap on the title opens the task and ticks nothing', (await opened()) && status(TYRE) === 'todo')
  await close()
  await press(await at(block(TYRE_B), 20, 45), 60)
  check('a tap under the check opens it too', (await opened()) && status(TYRE) === 'todo')
  await close()

  await press(await at(block(TYRE_B), 120, 30), 650)
  check('a hold opens nothing and ticks nothing', !(await opened()) && status(TYRE) === 'todo' && evs() === 0)
  check('…it lifts the block, with its handles', (await page.locator(`${block(TYRE_B)}.is-lifted .pc-handle`).count()) === 2)
  await page.screenshot({ path: new URL('./lifted.png', import.meta.url).pathname.slice(1) })
  await page.locator(`${block(TYRE_B)} .pc-block-menu`).tap(); await sleep(700)
  check('the lifted block’s ⋯ opens the menu', (await page.getByRole('dialog').getByText('Complete').count()) > 0)
  await close()
  await press(await at(block(TYRE_B), 120, 30), 650)
  await press(await at(block(TYRE_B), 120, 30), 60)
  check('a tap on the lifted block puts it down, and is only that', !(await sheets()) && !(await page.locator('.pc-block.is-lifted').count()) && evs() === 0)

  await press(await at(block(TYRE_B), 19, 15), 650, 64)
  check('a hold on the check and a drag moves the block an hour, unticked', evs() > 0 && status(TYRE) === 'todo' && state.rows.calendar_events.find((e) => e.id === eid(TYRE_B)).starts_at.startsWith('2026-10-21T07:30'), state.rows.calendar_events.find((e) => e.id === eid(TYRE_B)).starts_at)

  // A 15-minute block: its check sits right beside the title.
  await page.locator(block(70)).evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(400)
  await press(await at(block(70), 45, 12), 60)
  check('a tap on a 15-minute task opens it, unticked', (await opened()) && status(70) === 'todo')
  await close()
  await page.locator(block(70)).evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(400)
  await press(await at(block(70), 120, 12), 650)
  check('a hold on it only lifts it', !(await sheets()) && status(70) === 'todo' && (await page.locator(`${block(70)}.is-lifted`).count()) === 1)
  await press(await at(block(70), 120, 12), 60)

  const row = (n) => `[data-slot-task="${id(n)}"]`
  await page.locator(row(62)).evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(400)
  await press(await at(row(62), 40, 12), 60)
  check('a tap on a task in a Time block opens it', (await opened()) && status(62) === 'todo' && status(61) === 'todo')
  await close()
  await press(await at(row(62), 11, 12), 60)
  check('a tap on its check ticks it, and only it', status(62) === 'done' && status(61) === 'todo')

  await page.locator(block(TYRE_B)).evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(400)
  await press(await at(block(TYRE_B), 19, 15), 60)
  check('a tap on the check ticks the task', status(TYRE) === 'done' && !(await sheets()))
  check('no page errors', !errors.length, errors.join(' | '))
  await ctx.close()
  console.log(`${results.filter(Boolean).length}/${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
}
await browser.close()
