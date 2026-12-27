// The focus garden, part 1 (docs/phases/GARDEN.md) on the REAL app against a MOCKED backend (the focus-d3 recipe).
//   node verify.mjs <outDir> [baseUrl=http://localhost:5246] [playwright-core index.mjs]     ONLY=f,g,r,s,l to pick
// Dev server: npx vite --mode mock --port 5246 --host ::   (app/.env.mock.local points at a dead backend)
// The day: Sunday 27 Dec 2026, 2:16 PM in Cairo (UTC+2). Autumn has 31 trees, winter 13.
//   f · the Focus page's states, desktop and phone    g · /garden: plot, card, seeds, past season, zoom
//   r · how a round ends: runs out, ✓, give up, +5, reload    s · styles × day/night    l · long-break view
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const [, , OUT, BASE = 'http://localhost:5246', PW] = process.argv
const { chromium } = await import(pathToFileURL(PW).href)
fs.mkdirSync(OUT, { recursive: true })
let bad = 0
const check = (name, ok, d = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${d !== '' ? ' — ' + d : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(k)
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const UID = '00000000-0000-4000-8000-00000000fd31'
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp: 4102444800 })}.x`
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const session = { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const at = (mo, d, h, m = 0) => new Date(Date.UTC(2026, mo - 1, d, h - 2, m)).toISOString()
const NOW = new Date(at(12, 27, 14, 16)), C = at(9, 1, 9)
const uid = (p, n) => `${p}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AREAS = ['Studying 📚', 'Work', 'Health 🌿', 'Learning', 'Self-care'].map((name, i) => ({ id: uid('a', i), user_id: UID, name, sort_order: i, domain_id: null, color: null, active: true, deleted_at: null, created_at: C, updated_at: C }))
const task = (n, title, o = {}) => ({ id: uid(1, n), title, user_id: UID, project_id: null, domain_id: null, area_id: null, notes: null, status: 'todo', due_at: null, scheduled_start: null, scheduled_end: null, top3: false, top3_rank: null, snoozed_until: null, recurrence_rule: null, labels: [], priority: null, duration_min: null, someday: false, reminder_at: null, reminder_sent: false, completed_at: null, paused: false, milestone_id: null, deleted_at: null, parent_task_id: null, slot_id: null, slot_date: null, created_at: C, updated_at: C, ...o })
const TASKS = [
  task(1, 'Write the chapter 3 outline', { top3: true, top3_rank: 1, area_id: AREAS[0].id, scheduled_start: at(12, 27, 14), scheduled_end: at(12, 27, 16), duration_min: 120 }),
  task(2, 'Reply to Omar about the venue', { top3: true, top3_rank: 2, duration_min: 15 }),
  ...Array.from({ length: 30 }, (_, i) => task(10 + i, `Finished thing ${i + 1}`, { status: 'done', area_id: AREAS[i % 5].id, completed_at: at(10 + (i % 3), 1 + (i % 27), 12) })),
  task(90, 'Imported long ago', { status: 'done', completed_at: at(7, 5, 12) }),
]
const SP = ['olive', 'mint', 'jasmine', 'lavender', 'lemon']
const tree = (n, iso, o = {}) => ({ id: uid('b', n), user_id: UID, species: SP[n % 5], outcome: n % 11 === 7 ? 'wilted' : 'grown', minutes: n % 4 === 0 ? 50 : 25, planted_at: iso, ended_at: iso, task_id: uid(1, 10 + (n % 30)), area_id: n % 6 === 5 ? null : AREAS[(n * 2) % 5].id, created_at: iso, updated_at: iso, ...o })
const PLANTS = [...Array.from({ length: 31 }, (_, i) => tree(i, at(9 + Math.floor(i / 11), 2 + ((i * 2) % 26), 10 + (i % 6)))), ...Array.from({ length: 13 }, (_, i) => tree(40 + i, at(12, 1 + i * 2, 11)))]
const EV = [{ id: uid('e', 1), user_id: UID, title: 'Deep work', starts_at: at(12, 27, 14), ends_at: at(12, 27, 16), all_day: false, task_id: uid(1, 1), source: 'manual', gcal_id: null, gcal_etag: null, busy: true, type: 'task', color: '#B59CE3', deleted_at: null, recurrence_rule: null, recurrence_exdates: null, project_id: null, series_id: null, external_ref: null, remind_min: null, created_at: C, updated_at: C }]
const SETTINGS = { id: uid('a', 99), user_id: UID, onboarded_at: C, display_name: 'Demo', timezone: 'Africa/Cairo', created_at: C, updated_at: C }
const tables = () => structuredClone({ tasks: TASKS, calendar_events: EV, areas: AREAS, garden_plants: PLANTS, inbox_items: [], projects: [], domains: [], people: [], app_settings: [SETTINGS], routines: [], routine_completions: [], journal_entries: [], time_entries: [], interactions: [], activity_log: [] })
const BLOCK = { title: 'Deep work', start: at(12, 27, 14), end: at(12, 27, 16), srcStart: at(12, 27, 14), srcEnd: at(12, 27, 16), color: 'var(--blk-iris)', ink: 'var(--blk-iris-ink)', rounds: 4, fill: true, fromCalendar: true, eventId: uid('e', 1) }
const sess = (o) => JSON.stringify({ mode: 'pomodoro', isRunning: false, secondsLeft: 1500, stopwatchSeconds: 0, stopwatchStartIso: '', stopwatchStartStr: '', currentRound: 1, breakType: 'short', activeTask: { id: uid(1, 1), project_id: null, area_id: AREAS[0].id }, pomodoroStartIso: null, block: BLOCK, kept: 0, savedAt: NOW.getTime(), roundSec: 1500, roundSpecies: null, ...o })
const run = (left, o = {}) => sess({ isRunning: true, secondsLeft: left, pomodoroStartIso: new Date(NOW.getTime() - (1500 - left) * 1000).toISOString(), roundSpecies: 'olive', ...o })
const ST = { idle: sess({}), running: run(600), paused: run(980, { isRunning: false }), end: sess({ mode: 'break', secondsLeft: 300, kept: 1, roundSpecies: 'olive' }), break: sess({ mode: 'break', isRunning: true, secondsLeft: 252, kept: 1, roundSpecies: 'olive' }), done: sess({ kept: 4 }) }
const FS = { focusRoundMin: 25, shortBreakMin: 5, longBreakMin: 20, roundsBeforeLongBreak: 4, autoStartNextRound: true, autoStartBreaks: false, gentleChime: false, gardenViewOnLongBreaks: true, fitBlock: true, pill: true, seedSpecies: 'olive' }
const DESK = { viewport: { width: 1440, height: 1000 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
async function open(route, o = {}) {
  const ctx = await browser.newContext({ ...(o.view ?? DESK), deviceScaleFactor: 1, timezoneId: 'Africa/Cairo', locale: 'en-US', reducedMotion: o.motion ? 'no-preference' : 'reduce' })
  await ctx.addInitScript(([sj, u, t, seeds]) => {
    if (sessionStorage.getItem('kf-seeded')) return
    sessionStorage.setItem('kf-seeded', '1')
    localStorage.setItem('kf-download-bar-dismissed', '1'); localStorage.setItem('sb-127-auth-token', sj); localStorage.setItem('kf_tour_done', '1')
    localStorage.setItem(`kf-whats-new:${u}`, JSON.stringify({ seen: '99.0.0', notified: '99.0.0', checkedAt: t }))
    for (const [k, v] of Object.entries(seeds)) localStorage.setItem(k, v)
  }, [JSON.stringify(session), UID, NOW.getTime(), { kf_theme: 'day', kf_theme_mode: 'light', kf_ui_scale: '1', kf_focus_settings: JSON.stringify({ ...FS, ...(o.fs ?? {}) }), ...(o.seeds ?? {}) }])
  const state = { rows: { ...tables(), ...(o.rows ?? {}) }, writes: [] }
  await ctx.route('http://127.0.0.1:9/**', async (r) => {
    const q = r.request(), url = new URL(q.url()), t = url.pathname.replace('/rest/v1/', '')
    if (!['GET', 'HEAD'].includes(q.method())) {
      let body = null; try { body = q.postDataJSON() } catch { body = q.postData() }
      state.writes.push({ method: q.method(), table: t, body })
      const rows = (state.rows[t] ??= [])
      if (body && typeof body === 'object') for (const row of [body].flat()) { const i = rows.findIndex((x) => x.id === row.id); if (i < 0) rows.push(row); else rows[i] = { ...rows[i], ...row } }
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
    }
    if (url.pathname.startsWith('/auth/v1/user')) return r.fulfill({ json: user })
    const rows = state.rows[t] ?? []
    if ((q.headers().accept ?? '').includes('vnd.pgrst.object')) return (rows.length ? r.fulfill({ json: rows[0] }) : r.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' } })).catch(() => {})
    return r.fulfill({ json: rows, headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` } }).catch(() => {})
  })
  const page = await ctx.newPage()
  await page.clock.install({ time: NOW })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => { if (r.url().includes('/ds/assets/garden/') && (r.status() >= 400 || !(r.headers()['content-type'] ?? '').includes('image'))) errors.push('missing art ' + r.url()) })
  await page.goto(BASE + route, { waitUntil: 'networkidle' }).catch(() => {})
  await sleep(o.wait ?? 1500)
  return { ctx, page, errors, state }
}
const shot = (p, n, full) => p.screenshot({ path: path.join(OUT, n + '.png'), fullPage: !!full })
const body = (p) => p.locator('body').innerText()
const planted = (s) => s.writes.filter((w) => w.table === 'garden_plants').flatMap((w) => [w.body].flat())
const timed = (s) => s.writes.filter((w) => w.table === 'time_entries').flatMap((w) => [w.body].flat())
const jobs = []

if (want('f')) for (const [dev, view] of [['desk', DESK], ['phone', PHONE]]) for (const [st, seed] of Object.entries(ST)) jobs.push(async () => {
  const { ctx, page, errors } = await open('/focus', { view, seeds: { kf_focus_session: seed } })
  await shot(page, `focus-${dev}-${st}`, dev === 'phone')
  const t = await body(page)
  check(`f ${dev} ${st}: no "bud" wording`, !/\bbuds?\b/i.test(t), (t.match(/.*\bbuds?\b.*/i) ?? [''])[0])
  check(`f ${dev} ${st}: no page errors`, !errors.length, errors.join(' | '))
  const w = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  check(`f ${dev} ${st}: no sideways scroll`, w <= 0, w)
  if (st === 'running') check(`f ${dev}: the garden window is there`, /winter garden/i.test(t))
  await ctx.close()
})
if (want('g')) for (const [dev, view] of [['desk', DESK], ['phone', PHONE]]) jobs.push(async () => {
  const { ctx, page, errors } = await open('/garden', { view })
  await shot(page, `garden-${dev}`, true)
  const t = await body(page)
  check(`g ${dev}: winter title and 13 trees`, /Winter 2026.27/.test(t) && /13 trees/.test(t), t.slice(0, 160).replace(/\n/g, ' / '))
  check(`g ${dev}: no small plants in part 1`, !/small plants/i.test(t))
  check(`g ${dev}: 27 seeds listed`, /Royal poinciana/i.test(t) && /Prickly pear/i.test(t))
  const plant = page.getByRole('button', { name: /(olive|mint|jasmine|lavender|lemon).*min/i })
  check(`g ${dev}: a button per tree`, (await plant.count()) >= 11, await plant.count())
  await plant.first().focus(); await page.keyboard.press('Enter'); await sleep(500)
  await shot(page, `garden-${dev}-card`)
  await page.keyboard.press('Escape'); await sleep(300)
  const autumn = page.getByRole('button', { name: /Autumn 2026/ }).first()
  await autumn.click(); await sleep(600)
  await shot(page, `garden-${dev}-autumn`, true)
  check(`g ${dev}: autumn shows 31 trees`, /31 trees/.test(await body(page)))
  check(`g ${dev}: no page errors`, !errors.length, errors.join(' | '))
  await ctx.close()
})
if (want('r')) {
  const one = (name, seed, act, verify) => jobs.push(async () => {
    const h = await open('/focus', { seeds: { kf_focus_session: seed } })
    try { await act(h.page, h); await sleep(900); await verify(h) } catch (e) { check(`r ${name}`, false, e.message.split('\n')[0]) }
    check(`r ${name}: no page errors`, !h.errors.length, h.errors.join(' | '))
    await h.ctx.close()
  })
  one('runs out', run(3), async (p) => { await p.clock.runFor(5000) }, async (h) => {
    const r = planted(h.state); check('r runs out: one grown olive, 25 min, in Studying', r.length === 1 && r[0].outcome === 'grown' && r[0].minutes === 25 && r[0].species === 'olive' && r[0].area_id === AREAS[0].id, JSON.stringify(r))
    await shot(h.page, 'round-ran-out')
  })
  one('ended while away', run(600, { savedAt: NOW.getTime() - 3600_000 }), async () => {}, async (h) => {
    const r = planted(h.state); check('r ended while the app was closed: one grown, in Studying', r.length === 1 && r[0].outcome === 'grown' && r[0].area_id === AREAS[0].id, JSON.stringify(r))
  })
  one('✓ Done mid-round', run(610), async (p) => { await p.getByRole('button', { name: /Done/ }).first().click() }, async (h) => {
    const r = planted(h.state), e = timed(h.state); check('r ✓: one grown, 15 min, logged once', r.length === 1 && r[0].outcome === 'grown' && r[0].minutes === 15 && e.length === 1 && e[0].duration_min === 15, JSON.stringify([r, e]))
  })
  one('✓ Done while paused', run(610, { isRunning: false }), async (p) => { await p.getByRole('button', { name: /Done/ }).first().click() }, async (h) => {
    check('r ✓ paused: grown and logged', planted(h.state).length === 1 && timed(h.state)[0]?.duration_min === 15, JSON.stringify([planted(h.state), timed(h.state)]))
  })
  one('+5 then ✓', run(610), async (p) => { await p.getByRole('button', { name: '+5 min' }).click(); await sleep(200); await p.getByRole('button', { name: /Done/ }).first().click() }, async (h) => {
    check('r +5 then ✓: still 15 min', planted(h.state)[0]?.minutes === 15 && timed(h.state)[0]?.duration_min === 15, JSON.stringify([planted(h.state), timed(h.state)]))
  })
  one('give up early', run(1470), async (p) => { await p.getByRole('button', { name: /Give up/ }).click() }, async (h) => {
    check('r give up at 30 s: nothing planted, no question', planted(h.state).length === 0 && !/will wilt/.test(await body(h.page)))
  })
  one('give up', run(600), async (p) => { await p.getByRole('button', { name: /Give up/ }).click(); await sleep(400); await shot(p, 'give-up-card'); check('r give up asks first', /The olive will wilt/i.test(await body(p))); await p.getByRole('button', { name: /^Give up$/ }).last().click() }, async (h) => {
    const r = planted(h.state); check('r give up: one withered, no time logged', r.length === 1 && r[0].outcome === 'wilted' && r[0].minutes === 15 && timed(h.state).length === 0, JSON.stringify(r)); await shot(h.page, 'gave-up')
  })
  one('reload', run(600), async (p) => { await p.getByRole('button', { name: '+5 min' }).click(); await sleep(200); await p.reload({ waitUntil: 'networkidle' }); await sleep(1200) }, async (h) => {
    const s = await h.page.evaluate(() => JSON.parse(localStorage.getItem('kf_focus_session'))); check('r reload keeps the round length and species', s.roundSec === 1800 && s.roundSpecies === 'olive', JSON.stringify({ r: s.roundSec, sp: s.roundSpecies, left: s.secondsLeft }))
  })
  jobs.push(async () => {
    const { ctx, page } = await open('/focus', { seeds: { kf_focus_session: ST.idle } })
    const chip = page.getByRole('button', { name: /olive/i }).first(); await chip.click(); await sleep(500); await shot(page, 'seed-picker')
    check('r the picker shows locked seeds with points', /opens at/i.test(await body(page)))
    await ctx.close()
  })
}
if (want('s')) for (const style of ['journal', 'bubbly', 'glass']) for (const theme of ['day', 'night']) jobs.push(async () => {
  const seeds = { kf_theme: theme, kf_theme_mode: theme === 'night' ? 'dark' : 'light', kf_style: style, kf_focus_session: ST.running }
  const { ctx, page } = await open('/focus', { seeds })
  const on = await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.themeStyle ?? 'journal'])
  check(`s ${style} ${theme} applied`, on[0] === theme && on[1] === style, on.join(' '))
  await shot(page, `style-focus-${style}-${theme}`)
  await page.evaluate(() => { history.pushState({}, '', '/garden'); dispatchEvent(new PopStateEvent('popstate')) }); await sleep(1500)
  await shot(page, `style-garden-${style}-${theme}`)
  await ctx.close()
})
if (want('l')) jobs.push(async () => {
  const { ctx, page, errors } = await open('/focus', { seeds: { kf_focus_session: sess({ mode: 'garden', breakType: 'long', secondsLeft: 1200, kept: 2 }) } })
  await shot(page, 'long-break'); check('l long-break view: no errors', !errors.length, errors.join(' | ')); check('l footer kept', /Stay a while/.test(await body(page)))
  await ctx.close()
})
const next = async () => { for (let j; (j = jobs.shift()); ) await j().catch((e) => check('job', false, e.message.split('\n')[0])) }
await Promise.all(Array.from({ length: +(process.env.TABS ?? 3) }, next)) // fewer tabs when the PC is busy
await browser.close()
console.log(bad ? `${bad} FAILED` : 'ALL PASS')
process.exit(bad ? 1 : 0)
