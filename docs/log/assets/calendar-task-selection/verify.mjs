// v165-cal-add (Kai 2026-11-16, Next up decisions §1 A "Type in place"): adding to the calendar, desktop and phone.
// On the REAL app against a MOCKED backend (dev server in `--mode mock`, a made-up session in localStorage, Playwright
// answers every REST call; writes are recorded).
//   node verify.mjs <outDir> [baseUrl=http://127.0.0.1:5267] [playwright-core path]          ONLY=d,p,o to run some sections
// The day: Monday 16 Nov 2026, Cairo (UTC+2), 12:09. An empty afternoon, one event "Standup" at 09:00.
//   D  desktop (1280x800): a click on an empty slot is a draft hour with the caret in its title; a drag is the dragged
//      range; Enter saves (1 click + type + Enter for a 1-hour event); Esc discards; a press outside discards when empty
//      and saves when titled (and never opens the next draft); Enter on an empty title waits; "Study Crypto task" and a
//      leading "t " make a task; "… block" a Time block; right-click's New Time Block; Undo; the old popover, "More
//      options" and /new are gone; a saved block's click is the existing details popover
//   P  phone (390x844): a tap is a 1-hour draft with the keyboard's field focused INSIDE the tap (focus() called in the
//      click's own task, transient activation on); 16px (no iOS zoom); in view above a 300px keyboard; Enter saves
//      (1 tap + type + Enter); Esc and an empty outside tap discard; a titled outside tap saves; the old sheet is gone;
//      a saved block's tap is the existing sheet
//   O  offline: the block shows at once and the outbox keeps the write until the network is back
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const OUT = process.argv[2]
const BASE = process.argv[3] ?? 'http://127.0.0.1:5267'
const PW = process.argv[4] ?? 'D:/Installations/Dev-Environment/npm-global/node_modules/openclaw/node_modules/playwright-core/index.mjs'
const { chromium } = await import(pathToFileURL(PW).href)
fs.mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ' — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(k)

// ── session ──
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const UID = '00000000-0000-4000-8000-00000000cc11'
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp: 4102444800 })}.x`
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const session = { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }

// ── the day: Mon 16 Nov 2026, Cairo = UTC+2 ──
const cairo = (hhmm, day = 16) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(2026, 10, day, h - 2, m))
}
const NOW = cairo('12:09')
const CREATED = cairo('07:00', 1).toISOString()
const eid = (n) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const EVENTS = [{
  id: eid(1), user_id: UID, title: 'Standup', starts_at: cairo('09:00').toISOString(), ends_at: cairo('09:30').toISOString(), all_day: false, task_id: null, source: 'native',
  gcal_id: null, gcal_etag: null, busy: true, type: 'event', color: null, recurrence_rule: null, recurrence_exdates: [], series_id: null, project_id: null, deleted_at: null, created_at: CREATED, updated_at: CREATED,
}]
const SETTINGS = { id: 'a0000000-0000-4000-8000-000000000001', user_id: UID, onboarded_at: '2026-01-02T00:00:00Z', display_name: 'Demo', help_seen: ['hint:calendar'], calendar_day_count: 7, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const tables = () => structuredClone({ tasks: [], calendar_events: EVENTS, inbox_items: [], projects: [], domains: [], areas: [], app_settings: [SETTINGS], activity_log: [] })

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const desktop = { viewport: { width: 1280, height: 800 } }
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

async function open(route = '/calendar', o = {}) {
  const view = o.view ?? desktop
  const ctx = await browser.newContext({ ...view, deviceScaleFactor: 1, timezoneId: 'Africa/Cairo', locale: 'en-US' })
  await ctx.addInitScript(([sess, uid, now, opts]) => {
    localStorage.setItem('kf_theme', 'day'); localStorage.setItem('kf-download-bar-dismissed', '1')
    localStorage.setItem('sb-127-auth-token', sess)
    localStorage.setItem('kf.calRailFolded', '1')
    if (opts?.rail) localStorage.setItem('kf.calRailFolded', '0')
    localStorage.setItem('kf.calRailWidth', '340')
    localStorage.setItem('kf.calPlanning', opts?.planning ? '1' : '0')
    localStorage.setItem('kf.calViewOptions', JSON.stringify({ hour24: true }))
    localStorage.setItem(`kf-whats-new:${uid}`, JSON.stringify({ seen: '99.0.0', notified: '99.0.0', checkedAt: now }))
    // Every focus() on a field: was it made inside a click's own task (the phone keyboard's condition), with activation?
    window.__focus = []
    let inClick = false
    document.addEventListener('click', () => { inClick = true; setTimeout(() => { inClick = false }, 0) }, true)
    const focus = HTMLElement.prototype.focus
    HTMLElement.prototype.focus = function (...a) {
      window.__focus.push({ cls: String(this.className), inClick, active: navigator.userActivation?.isActive ?? null })
      return focus.apply(this, a)
    }
  }, [JSON.stringify(session), UID, NOW.getTime(), o])
  const state = { rows: tables(), writes: [] }
  await ctx.route('http://127.0.0.1:9/**', async (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const table = url.pathname.replace('/rest/v1/', '')
    if (req.method() !== 'GET' && req.method() !== 'HEAD') {
      let body = null
      try { body = req.postDataJSON() } catch { body = req.postData() }
      state.writes.push({ method: req.method(), table, body })
      const rows = (state.rows[table] ??= [])
      if (body && typeof body === 'object') {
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
  await page.clock.install({ time: NOW })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' })
  await sleep(1800)
  return { ctx, page, errors, state }
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
const writesOf = (state, table, from = 0) => state.writes.slice(from).filter((w) => w.table === table).flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body]))
const ISO = (hhmm, day) => cairo(hhmm, day).toISOString()
const draft = (page) => page.evaluate(() => {
  const input = document.querySelector('.kf-draft-input')
  if (!input) return null
  const r = input.getBoundingClientRect()
  const box = input.closest('.fc-event-mirror, .pc-draft')?.getBoundingClientRect()
  return { value: input.value, focused: document.activeElement === input, top: r.top, bottom: r.bottom, h: box?.height ?? 0, fs: parseFloat(getComputedStyle(input).fontSize), time: document.querySelector('.kf-draft-time')?.textContent ?? '' }
})
const noDraft = async (page) => (await draft(page)) === null


try {
 for (const planning of [false,true]) {
  const label = planning ? 'planning' : 'rail'
  const {ctx,page,state,errors} = await open('/calendar',{rail:true,planning})
  const input = page.locator('.kf-inline-task-input:visible').first()
  await input.waitFor({state:'visible',timeout:20000})
  for (const title of ['Bulk alpha','Bulk beta','Bulk gamma']) {
   await input.fill(title); await input.press('Enter'); await sleep(500)
  }
  const panel = page.locator(planning ? '.cal-plan' : '.cal-rail')
  const rows = panel.locator('.unscheduled-task[data-task-id]:visible')
  check(label+' three tasks visible',await rows.count()===3)
  await rows.nth(0).click({modifiers:['Control']})
  check(label+' Ctrl-click selects without opening',await rows.nth(0).evaluate(el=>el.classList.contains('cal-task-selected')) && await page.locator('[role="dialog"]').count()===0)
  await rows.nth(2).click({modifiers:['Shift']})
  check(label+' Shift range selects all three',await panel.locator('.cal-task-selected').count()===3)
  check(label+' selection does not highlight browser text',await page.evaluate(()=>window.getSelection()?.toString()===''))
  const toolbar = page.getByRole('toolbar')
  check(label+' bulk toolbar has count',await toolbar.innerText().then(t=>t.includes('3 selected')))
  await page.keyboard.press('Escape'); await sleep(150)
  check(label+' Escape clears',await panel.locator('.cal-task-selected').count()===0 && await toolbar.count()===0)
  await panel.getByRole('button',{name:'Select tasks',exact:true}).click()
  await panel.getByRole('checkbox',{name:'Select Bulk alpha',exact:true}).click()
  await panel.getByRole('checkbox',{name:'Select Bulk gamma',exact:true}).click()
  check(label+' checkbox selects two',await panel.locator('.cal-task-selected').count()===2)
  check(label+' selection does not complete tasks',state.rows.tasks.every(t=>t.status==='todo'))
  await rows.first().hover();
  await panel.getByRole('button',{name:'Plan Bulk alpha',exact:true}).click(); await sleep(150)
  check(label+' selected row Plan targets the batch',await page.getByText('2 tasks',{exact:true}).count()>0)
  await page.keyboard.press('Escape'); await sleep(100)
  await toolbar.getByRole('button',{name:'Tomorrow',exact:true}).click(); await sleep(700)
  const tasks = [...new Map(writesOf(state,'tasks').map(t=>[t.id,t])).values()]
  check(label+' Tomorrow affects only selection',tasks.filter(t=>['Bulk alpha','Bulk gamma'].includes(t.title)).every(t=>t.due_at.startsWith('2026-11-17')) && tasks.find(t=>t.title==='Bulk beta')?.due_at.startsWith('2026-11-16'))
  await page.locator('.kf-toast').filter({hasText:/Tomorrow|tomorrow/}).getByRole('button',{name:'Undo',exact:true}).last().click(); await sleep(600)
  check(label+' one Undo restores both dates',state.rows.tasks.every(t=>t.due_at.startsWith('2026-11-16')))
  await input.focus(); await page.keyboard.press('Control+a'); await sleep(150)
  check(label+' Ctrl+A from empty quick add selects visible tasks',await panel.locator('.cal-task-selected').count()===3)
  await page.keyboard.press('Escape'); await input.fill('keep these words'); await page.keyboard.press('Control+a')
  check(label+' filled input keeps native select-all',await panel.locator('.cal-task-selected').count()===0 && await input.evaluate(el=>el.selectionEnd-el.selectionStart===el.value.length))
  await input.fill('')
  await panel.getByRole('button',{name:'Select tasks',exact:true}).click()
  await panel.getByRole('checkbox',{name:'Select Bulk alpha',exact:true}).click()
  await panel.getByRole('checkbox',{name:'Select Bulk beta',exact:true}).click()
  await toolbar.getByRole('button',{name:'Delete',exact:true}).click(); await sleep(700)
  check(label+' bulk delete trashes only selection',state.rows.tasks.filter(t=>t.deleted_at).map(t=>t.title).sort().join(',')==='Bulk alpha,Bulk beta' && !state.rows.tasks.find(t=>t.title==='Bulk gamma')?.deleted_at)
  await page.locator('.kf-toast').filter({hasText:/Deleted|deleted|Trash|trash/}).getByRole('button',{name:'Undo',exact:true}).last().click(); await sleep(650)
  check(label+' one Undo restores trashed tasks',state.rows.tasks.every(t=>!t.deleted_at))
  // A normal click still opens a task after selection mode is cancelled.
  await rows.first().click(); await sleep(250)
  check(label+' normal click still opens details',await page.getByRole('dialog').count()>0)
  await page.keyboard.press('Escape')
  await panel.getByRole('button',{name:'Select tasks',exact:true}).click()
  await panel.getByRole('button',{name:'Select all',exact:true}).click()
  check(label+' Select all button selects every visible task',await panel.locator('.cal-task-selected').count()===3)
  if (planning) {
   await panel.locator('.cal-plan-tabs').getByRole('button',{name:'Overdue',exact:true}).click(); await sleep(200)
   check('planning filter removes hidden selections',await toolbar.count()===0)
   await panel.locator('.cal-plan-tabs').getByRole('button',{name:'All',exact:true}).click()
  } else {
   await panel.locator('[data-section="today"]').getByRole('button').first().click(); await sleep(200)
   check('rail folded section removes hidden selections',await toolbar.count()===0)
   await panel.locator('[data-section="today"]').getByRole('button').first().click()
  }
  if (await panel.getByRole('button',{name:'Cancel selection',exact:true}).isVisible()) await panel.getByRole('button',{name:'Cancel selection',exact:true}).click()
  await panel.getByRole('button',{name:'Select tasks',exact:true}).click()
  await panel.getByRole('button',{name:'Select all',exact:true}).click()
  await shot(page,label+'-bulk-day')
  await page.evaluate(()=>document.documentElement.setAttribute('data-theme','night'))
  await shot(page,label+'-bulk-night')
  check(label+' cards disable native text selection',await rows.first().evaluate(el=>getComputedStyle(el).userSelect==='none'))
  check(label+' quick add remains text-selectable',await input.evaluate(el=>getComputedStyle(el).userSelect!=='none'))
  check(label+' no page errors',errors.length===0,errors.join(';'))
  await ctx.close()
 }
} finally {
 await browser.close()
 fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2))
}
if(results.some(r=>!r.ok)) process.exitCode=1
