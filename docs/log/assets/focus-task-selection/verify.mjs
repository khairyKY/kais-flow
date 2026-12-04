// focus-d3 (2026-10-31): Kai's pick from design-export/Focus redesign.html — D3, the timer in the middle, flower
// option (i) beside it, Break option 1 — on the REAL app against a MOCKED backend (the motion-pages recipe: dev
// server --mode mock, a made-up session, Playwright answers every REST call and applies writes to the rows).
//   node verify.mjs <outDir> [baseUrl=http://localhost:5345] [playwright-core path]     (ONLY=s,c,t,p,k,e to pick)
// playwright-core: the old omniroute copy is gone from this machine — pass an install's index.mjs (ios-pwa did
// the same); Chrome itself is the system one.
// The day: Saturday 31 Oct 2026 in Cairo (UTC+2: Egypt's summer time ended on the 29th), the clock at 2:16 PM as drawn.
//   s · every state, desktop 1440 and phone 390, against the spec's own frames (spec-*.png beside app-*.png)
//   c · the segments wear the block's colour; a block with no colour is Iris; a Fern block is Fern
//   t · the timeline: blooms above the kept focus segments on the top timeline, none in the hour column
//   p · the pill follows to other pages (segments, no flowers), tap → back to Focus
//   k · the tray flyout (Windows / Mac): the timeline only, no flowers; the tray icon state carries the colour
//   e · the calendar has no split; starting from the Now card, a task and a block's menu lands on the block in rounds
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const OUT = process.argv[2]
const BASE = process.argv[3] ?? 'http://localhost:5345'
const PW = process.argv[4] ?? 'D:/temp/claude/D--Coding-kais-flow/364f4c21-606b-40e0-a1f2-b46300b06cdf/scratchpad/pw/node_modules/playwright-core/index.mjs'
// The spec page lives untracked in the main checkout's design-export/ (SPEC= to point elsewhere).
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))
const SPEC_FILE = process.env.SPEC ?? [path.resolve(HERE, '../../../../design-export/Focus redesign.html'), 'D:/Coding/kais-flow/design-export/Focus redesign.html'].find((f) => fs.existsSync(f))
const SPEC = SPEC_FILE && pathToFileURL(SPEC_FILE).href
const { chromium } = await import(pathToFileURL(PW).href)
fs.mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ' — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(k)

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const UID = '00000000-0000-4000-8000-00000000fd30'
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp: 4102444800 })}.x`
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const session = { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }

// Cairo is UTC+2 on 31 Oct 2026 (summer time ended the night of 29/30 Oct).
const cairo = (hhmm, day = 31) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(2026, 9, day, h - 2, m))
}
const iso = (hhmm, day) => cairo(hhmm, day).toISOString()
const CREATED = iso('09:00', 1)
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const eid = (n) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const task = (n, title, over = {}) => ({
  id: id(n), title, user_id: UID, project_id: null, domain_id: null, area_id: null, notes: null, status: 'todo', due_at: null, scheduled_start: null,
  scheduled_end: null, top3: false, top3_rank: null, snoozed_until: null, recurrence_rule: null, labels: [], priority: null, duration_min: null, someday: false,
  reminder_at: null, reminder_sent: false, completed_at: null, paused: false, milestone_id: null, deleted_at: null, parent_task_id: null, slot_id: null, slot_date: null,
  created_at: CREATED, updated_at: CREATED, ...over,
})
const OUTLINE = 1, OMAR = 2, DENTIST = 3, READ = 4, ESSAY = 5
const TASKS = [
  task(OUTLINE, 'Write the chapter 3 outline', { top3: true, top3_rank: 1, scheduled_start: iso('14:00'), scheduled_end: iso('16:00'), duration_min: 120 }),
  task(OMAR, 'Reply to Omar about the venue', { top3: true, top3_rank: 2, duration_min: 15, due_at: iso('18:00') }),
  task(DENTIST, 'Book the dentist', { top3: true, top3_rank: 3, duration_min: 5, due_at: iso('18:00') }),
  task(READ, 'Read 20 pages', { duration_min: 30, due_at: iso('20:00') }),
  task(ESSAY, 'Edit the essay', { duration_min: 60 }),
]
const ev = (n, title, from, to, over = {}) => ({
  id: eid(n), user_id: UID, title, starts_at: iso(from), ends_at: iso(to), all_day: false, task_id: null, source: 'manual', gcal_id: null, gcal_etag: null,
  busy: true, type: 'event', color: null, deleted_at: null, recurrence_rule: null, recurrence_exdates: null, project_id: null, series_id: null,
  external_ref: null, remind_min: null, created_at: CREATED, updated_at: CREATED, ...over,
})
const IRIS = '#B59CE3', FERN = '#72BF8E', OCHRE = '#C9A658', CLAY = '#E29572'
const DEEP = 1, LUNCH = 2, GYM = 3, WRITING = 4
const EVENTS = [
  ev(LUNCH, 'Lunch with Mona', '13:00', '13:30', { color: OCHRE }),
  ev(DEEP, 'Deep work', '14:00', '16:00', { task_id: id(OUTLINE), type: 'task', color: IRIS }),
  ev(GYM, 'Gym', '17:00', '18:00', { color: CLAY }),
  ev(WRITING, 'Writing', '18:30', '20:30', { type: 'time_block', color: FERN }),
]
const SETTINGS = { id: 'a0000000-0000-4000-8000-000000000001', user_id: UID, onboarded_at: '2026-01-02T00:00:00Z', display_name: 'Demo', timezone: 'Africa/Cairo', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const tables = () => structuredClone({ tasks: TASKS, calendar_events: EVENTS, inbox_items: [], projects: [], domains: [], areas: [], people: [], app_settings: [SETTINGS], routines: [], routine_completions: [] })

// The session each state is seeded with (focusStore's kf_focus_session): Deep work 2:00–4:00, 4 buds, as drawn.
const BLOCK = { title: 'Deep work', start: iso('14:00'), end: iso('16:00'), srcStart: iso('14:00'), srcEnd: iso('16:00'), color: 'var(--blk-iris)', ink: 'var(--blk-iris-ink)', rounds: 4, fill: true, fromCalendar: true, eventId: eid(DEEP) }
const NOW = cairo('14:16')
const sess = (over) => JSON.stringify({ mode: 'pomodoro', isRunning: false, secondsLeft: 1500, stopwatchSeconds: 0, stopwatchStartIso: '', stopwatchStartStr: '', currentRound: 1, breakType: 'short', activeTask: { id: id(OUTLINE), project_id: null }, pomodoroStartIso: null, block: BLOCK, kept: 0, savedAt: NOW.getTime(), ...over })
const STATES = {
  idle: sess({}),
  running: sess({ isRunning: true, secondsLeft: 1090, kept: 2, currentRound: 3, pomodoroStartIso: iso('14:09') }),
  paused: sess({ secondsLeft: 980, kept: 2, currentRound: 3, pomodoroStartIso: iso('14:09') }),
  end: sess({ mode: 'break', secondsLeft: 300, kept: 3, currentRound: 3 }),
  break: sess({ mode: 'break', isRunning: true, secondsLeft: 252, kept: 3, currentRound: 3 }),
  done: sess({ kept: 4, currentRound: 1 }),
}
// Breaks don't start by themselves in the round-end seed (else it would run on): the focus settings, synced pref.
const FOCUS_SETTINGS = JSON.stringify({ focusRoundMin: 25, shortBreakMin: 5, longBreakMin: 20, roundsBeforeLongBreak: 4, autoStartNextRound: true, autoStartBreaks: false, gentleChime: false, gardenViewOnLongBreaks: true, fitBlock: true, pill: true })

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const DESK = { viewport: { width: 1440, height: 900 } }
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

async function open(route, o = {}) {
  const ctx = await browser.newContext({ ...(o.view ?? DESK), deviceScaleFactor: 1, timezoneId: 'Africa/Cairo', locale: 'en-US', reducedMotion: 'reduce' })
  await ctx.addInitScript(([sessJson, uid, at, seeds, tauri]) => {
    // The Windows / Mac app played by a stub recording each tray.rs command (the tray-notify recipe).
    if (tauri) {
      window.__tauriCalls = []
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => { window.__tauriCalls.push({ cmd, args: args ?? null }); return cmd === 'autostart_get' ? false : null } }
    }
    if (sessionStorage.getItem('kf-seeded')) return
    sessionStorage.setItem('kf-seeded', '1')
    localStorage.setItem('kf_theme', 'day'); localStorage.setItem('kf-download-bar-dismissed', '1')
    localStorage.setItem('sb-127-auth-token', sessJson)
    localStorage.setItem('kf_tour_done', '1')
    localStorage.setItem(`kf-whats-new:${uid}`, JSON.stringify({ seen: '99.0.0', notified: '99.0.0', checkedAt: at }))
    for (const [k, v] of Object.entries(seeds)) localStorage.setItem(k, v)
  }, [JSON.stringify(session), UID, NOW.getTime(), { kf_focus_settings: FOCUS_SETTINGS, ...(o.seeds ?? {}) }, !!o.tauri])
  const state = { rows: tables(), writes: [] }
  await ctx.route('http://127.0.0.1:9/**', async (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const table = url.pathname.replace('/rest/v1/', '')
    if (o.delayRows && ['tasks','calendar_events'].includes(table)) await sleep(o.delayRows)
    if (req.method() !== 'GET' && req.method() !== 'HEAD') {
      let body = null
      try { body = req.postDataJSON() } catch { body = req.postData() }
      state.writes.push({ method: req.method(), table, query: url.search, body })
      const rows = (state.rows[table] ??= [])
      if (body && typeof body === 'object') for (const row of Array.isArray(body) ? body : [body]) {
        const i = rows.findIndex((x) => x.id === row.id)
        if (i === -1) rows.push(row)
        else rows[i] = { ...rows[i], ...row }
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
  await page.clock.install({ time: NOW })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' }).catch(() => {})
  await sleep(o.wait ?? 1800)
  return { ctx, page, errors, state }
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
const go = (page, url) => page.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate')) }, url)
const count = (page, sel) => page.locator(sel).count()
const text = (page, sel) => page.locator(sel).first().innerText().catch(() => '')
/** A token's computed colour (rgb), read off a probe in the page. */
const tokenRgb = (page, v) => page.evaluate((val) => { const p = document.createElement('span'); p.style.background = val; document.body.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c }, v)
const bg = (loc) => loc.first().evaluate((el) => getComputedStyle(el).backgroundColor).catch(() => null)
const bgImage = (loc) => loc.first().evaluate((el) => getComputedStyle(el).backgroundImage).catch(() => null)
const box = (loc) => loc.first().boundingBox().catch(() => null)


try {
 for (const [label,view] of [['desktop',DESK],['phone',PHONE]]) {
  const old = { ...BLOCK,title:'Study Economics for the midterm',start:iso('10:00'),end:iso('10:50'),srcStart:iso('10:00'),srcEnd:iso('10:50'),eventId:null,fromCalendar:false }
  const {ctx,page,errors}=await open('/focus',{view,delayRows:1500,seeds:{kf_focus_session:sess({block:old})}})
  await sleep(700)
  let state=await page.evaluate(()=>JSON.parse(localStorage.getItem('kf_focus_session')))
  check(label+' expired idle Economics plan is replaced',state.block.title!=='Study Economics for the midterm' && state.block.title!=='Focus' && Date.parse(state.block.end)>NOW.getTime())
  await page.getByRole('button',{name:'Choose another focus task',exact:true}).click()
  await page.getByRole('combobox').fill('Book the dentist')
  await page.getByRole('option',{name:/Book the dentist/}).click()
  await sleep(300)
  state=await page.evaluate(()=>JSON.parse(localStorage.getItem('kf_focus_session')))
  check(label+' selection updates both task and plan',state.activeTask.id===id(DENTIST) && state.block.title==='Book the dentist')
  check(label+' fresh plan begins now, remains idle and does not schedule a calendar event',Date.parse(state.block.start)>=NOW.getTime() && !state.isRunning && !state.block.fromCalendar)
  await shot(page,label+'-changed-task')
  await page.reload();await sleep(500)
  state=await page.evaluate(()=>JSON.parse(localStorage.getItem('kf_focus_session')))
  check(label+' selected plan survives reload',state.block.title==='Book the dentist')
  check(label+' no page errors',errors.length===0,errors.join(' | '))
  await ctx.close()
 }
 const {ctx,page}=await open('/focus',{seeds:{kf_focus_session:STATES.running}})
 await page.getByRole('button',{name:'Choose another focus task',exact:true}).click()
 await page.getByRole('combobox').fill('Book the dentist')
 await page.getByRole('option',{name:/Book the dentist/}).click();await sleep(300)
 const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('kf_focus_session')))
 check('running task selection preserves timer and kept rounds',state.isRunning && state.kept===2 && state.block.rounds===BLOCK.rounds && state.secondsLeft>1080 && state.secondsLeft<=1090)
 check('running selection drops the unrelated calendar association',state.block.title==='Book the dentist' && state.block.eventId===null && !state.block.fromCalendar)
 await ctx.close()
} finally { await browser.close() }
fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2))
const failed=results.filter(r=>!r.ok);console.log(results.length-failed.length+'/'+results.length+' passed');process.exit(failed.length?1:0)
