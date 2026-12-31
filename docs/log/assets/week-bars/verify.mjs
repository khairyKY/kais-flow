// Week bars and the lighter-day offer on the real app with a mocked backend (plan-compare recipe).
//   node verify.mjs <outDir> [baseUrl=http://localhost:5246] <playwright-core index.mjs>
// In app/: npx vite --mode mock --port 5246 --host :: (VITE_SUPABASE_URL=http://127.0.0.1:9,
// VITE_SUPABASE_ANON_KEY=mock in .env.mock.local). Set CHROME_PATH to use another Chrome binary.
// ONLY=phone or ONLY=desktop runs one device, so the two can run side by side.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , out, base = 'http://localhost:5246', playwright] = process.argv
assert(out && playwright, 'Pass an output directory, base URL and Playwright entry file.')
const { chromium } = await import(pathToFileURL(playwright).href)
fs.mkdirSync(out, { recursive: true })

const uid = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const userId = uid('f', 1)
const backend = 'http://127.0.0.1:9'
const at = (day, hour, minute = 0) => new Date(Date.UTC(2026, 11, day, hour - 2, minute)).toISOString()
const created = at(1, 9)
const now = at(27, 14, 16)
const midnight = at(27, 1, 30)
const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: created }
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId, role: 'authenticated', exp: 4102444800 })}.x`
const session = { access_token: token, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }

const common = { user_id: userId, created_at: created, updated_at: created }
const area = { ...common, id: uid('a', 1), name: 'Studying', domain_id: null, color: null, active: true, sort_order: 0, deleted_at: null }
const project = { ...common, id: uid('b', 1), name: 'Home', domain_id: null, status: 'active', deleted_at: null }
const task = (n, title, scheduled_start, scheduled_end, more) => ({
  ...common, id: uid('1', n), title, notes: null, status: 'todo', due_at: scheduled_start, scheduled_start, scheduled_end,
  top3: n === 1, top3_rank: n === 1 ? 1 : null, snoozed_until: null, recurrence_rule: null, labels: [], priority: null,
  duration_min: (Date.parse(scheduled_end) - Date.parse(scheduled_start)) / 60_000, someday: false, reminder_at: null,
  completed_at: null, deleted_at: null, parent_task_id: null, slot_id: null, slot_date: null, ...more,
})
const tasks = [
  task(1, 'Draft the chapter outline', at(27, 9), at(27, 10), { area_id: area.id, project_id: null }),
  task(2, 'Sort the kitchen shelves', at(27, 11), at(27, 11, 30), { area_id: null, project_id: project.id }),
]
const event = (n, title, starts_at, ends_at, more = {}) => ({
  ...common, id: uid('e', n), title, starts_at, ends_at, all_day: false, task_id: null, source: 'native', gcal_id: null,
  gcal_etag: null, busy: true, type: 'event', color: null, deleted_at: null, recurrence_rule: null, recurrence_exdates: null, ...more,
})
const taskEvent = (t, n) => event(n, t.title, t.scheduled_start, t.scheduled_end, { type: 'task', task_id: t.id })
const blocks = tasks.map(taskEvent)
const entry = (n, task_id, started_at, duration_min) => ({
  ...common, id: uid('c', n), task_id, started_at, duration_min,
  ended_at: new Date(Date.parse(started_at) + duration_min * 60_000).toISOString(), project_id: null, area_id: null,
})
const logged = [entry(1, tasks[0].id, at(27, 9), 90), entry(2, tasks[1].id, at(27, 12), 20), entry(3, null, at(27, 13), 10)]
const lateTask = task(1, 'Read the chapter 📚', at(26, 21), at(26, 22), { area_id: area.id, project_id: null })
const fullDayClass = event(7, 'Class', at(27, 8), at(27, 20), { source: 'gcal' })
const views = [
  ['desktop', { viewport: { width: 1440, height: 1000 } }],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
]
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})

async function mock(context, rows) {
  const state = {
    rows: structuredClone({
      calendar_events: blocks, tasks, areas: [area], projects: [project], domains: [], routines: [],
      routine_completions: [], inbox_items: [], activity_log: [], time_entries: [], journal_entries: [],
      app_settings: [{ ...common, id: uid('a', 9), onboarded_at: created, display_name: 'Demo', timezone: 'Africa/Cairo' }],
      ...rows,
    }),
    reads: new Set(),
    writes: [],
  }
  await context.route(`${backend}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user })
    const table = url.pathname.replace('/rest/v1/', '')
    const rows = (state.rows[table] ??= [])
    if (!['GET', 'HEAD'].includes(request.method())) {
      if (url.pathname.startsWith('/functions/')) return route.fulfill({ json: {} })
      const body = request.postDataJSON()
      for (const row of [body].flat()) {
        if (!row?.id) continue
        state.writes.push({ table, row })
        const index = rows.findIndex((previous) => previous.id === row.id)
        if (index === -1) rows.push(row)
        else rows[index] = { ...rows[index], ...row }
      }
      return route.fulfill({ status: 201, json: [] })
    }
    state.reads.add(table)
    if ((request.headers().accept ?? '').includes('vnd.pgrst.object')) {
      return rows.length ? route.fulfill({ json: rows[0] }) : route.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' } })
    }
    return route.fulfill({ json: rows, headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` } })
  })
  return state
}

const waitText = (scope, text) => scope.getByText(text, { exact: false }).first().waitFor()
const offer = (page) => page.getByRole('region', { name: 'Slipped blocks' })
const draft = (page) => page.getByRole('dialog', { name: /slipped blocks?/ })
const weekly = (page) => page.getByRole('region', { name: "This week's time" })
const fit = (page) => offer(page).getByRole('button', { name: /Fit .* in/ })
const calendarWrites = (state) => state.writes.filter(({ table }) => table === 'calendar_events').map(({ row }) => row)
// The sheet slides in on the page's mocked clock: let it settle first.
const shot = async (page, name) => { await page.waitForTimeout(600); return page.screenshot({ path: path.join(out, `${name}.png`) }) }
async function expectWrites(page, state, pairs) {
  for (let i = 0; i < 40 && calendarWrites(state).length < pairs.length; i++) {
    await page.waitForTimeout(100)
  }
  assert.deepEqual(calendarWrites(state).map(({ id, starts_at, ends_at }) => [id, starts_at, ends_at]), pairs)
}
async function checkOverflow(page) {
  const widths = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    main: document.querySelector('.app-main-content')?.scrollWidth,
  }))
  assert(widths.document <= widths.viewport && (widths.main ?? 0) <= widths.viewport, JSON.stringify(widths))
}

let failures = 0
async function scenario(device, viewport, name, options, run) {
  const theme = options.theme ?? 'day'
  const clock = options.clock ?? now
  const context = await browser.newContext({ ...viewport, deviceScaleFactor: 2, timezoneId: 'Africa/Cairo', locale: 'en-US', reducedMotion: 'reduce' })
  const label = `${device}-${name}-${theme}`
  const errors = []
  try {
    await context.addInitScript(({ auth, theme, userId, clock, prefs }) => {
      if (sessionStorage.getItem('kf-seeded')) return
      sessionStorage.setItem('kf-seeded', '1')
      const seed = {
        'sb-127-auth-token': auth, 'kf-download-bar-dismissed': '1', kf_tour_done: '1',
        [`kf-whats-new:${userId}`]: JSON.stringify({ seen: '99.0.0', notified: '99.0.0', checkedAt: Date.parse(clock) }),
        kf_theme: theme, kf_theme_mode: theme === 'night' ? 'dark' : 'light', kf_ui_scale: '1',
        ...prefs,
      }
      for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value)
    }, { auth: JSON.stringify(session), theme, userId, clock, prefs: options.prefs })
    const state = await mock(context, options.rows)
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install({ time: new Date(clock) })
    await page.goto(base + (options.route ?? '/today'), { waitUntil: 'networkidle' })
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, theme)
    await run(page, state, label)
    await checkOverflow(page)
    assert.deepEqual(errors, [])
    console.log(`PASS ${label}`)
  } catch (error) {
    failures++
    console.error(`FAIL ${label}\n${error.stack}\nPage errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}


const P=(w)=>({viewport:{width:w,height:844},isMobile:true,hasTouch:true}), D={viewport:{width:1280,height:900}}
const clk=at(27,10)
const W=(n,t,d,h1,m1,h2,m2,more={})=>task(n,t,at(d,h1,m1),at(d,h2,m2),{top3:false,top3_rank:null,...more})
// Tue 29: 9.5 h, exam on Wed 30. Dated tasks, as "add for Tuesday" makes them; the report has no date.
const tk=[W(1,'Weak spots',29,10,0,12,0),W(2,'Past paper',29,14,0,16,30),W(3,'Fix mistakes',29,17,0,19,0),W(4,'Project report 📚',29,19,30,22,30,{due_at:null}),W(5,'Read chapter 6',27,13,0,16,0),W(6,'Problem set',27,17,0,19,0)]
const ev=[...tk.map((t,i)=>taskEvent(t,10+i)),event(30,'Crypto exam',at(30,13),at(30,16)),event(31,'Lecture',at(28,9),at(28,12)),event(32,'Lab',at(31,9),at(31,17,30))]
const rows={tasks:tk,calendar_events:ev}
const day='/today?day=2026-12-29'
const settle=async p=>{await p.clock.runFor(2500);await p.waitForTimeout(350)}
const names=p=>p.locator('.week-bar').evaluateAll(b=>b.map(e=>e.getAttribute('aria-label')))
const snap=(p,l,full)=>p.screenshot({path:path.join(out,l+'.png'),fullPage:!!full})
const run=(l,vp,style,theme,o,fn)=>scenario(l,vp,style,{theme,clock:clk,rows,route:day,prefs:{kf_style:style},...o},async(p,s,label)=>{await settle(p);await fn(p,s,label)})
const look=async(p,s,l)=>{
  const n=await names(p); assert.equal(n.length,7,JSON.stringify(n)); assert(n.some(x=>/Tuesday, 9\.5 hours, overloaded/.test(x)),n.join('|')); assert(n.some(x=>/Wednesday, 3 hours, heavy, exam/.test(x)))
  const r=await p.locator('.week-bars').boundingBox(); assert(r.x>=0&&r.x+r.width<=p.viewportSize().width)
  await p.locator('.week-offer').waitFor(); await snap(p,l,true)}
const jobs=[
 ()=>run('look',P(390),'bubbly','day',{},async(p,s,l)=>{console.log((await names(p)).join('\n'));await look(p,s,l);console.log(await p.locator('.week-offer').innerText())}),
 ()=>run('look360',P(360),'bubbly','night',{},look),
 ()=>run('glass',P(390),'glass','day',{},look),
 ()=>run('journal',P(390),'journal','night',{},look),
 ()=>run('desk',D,'bubbly','day',{},look),
 ()=>run('move',P(390),'bubbly','day',{},async(p,s,l)=>{
   const b=p.locator('.week-offer button').first(), label=await b.innerText(); await b.click(); await settle(p)
   const n=await names(p); console.log('after move',label,n.join(' | ')); assert(!n.some(x=>/overloaded/.test(x)&&/Tuesday/.test(x)))
   assert(!await p.locator('.week-offer').count()); await snap(p,l)
   console.log('writes',JSON.stringify(s.writes.map(w=>[w.table??w.path,(w.body?.title??''),w.body?.starts_at??w.body?.due_at??''])).slice(0,600))
   await p.getByRole('button',{name:'Undo'}).click(); await settle(p); const m=await names(p); assert(m.some(x=>/Tuesday, 9\.5 hours, overloaded/.test(x)),m.join('|')); await p.locator('.week-offer').waitFor()}),
 ()=>run('keep',P(390),'bubbly','day',{},async(p)=>{
   await p.getByRole('button',{name:'Keep it'}).click(); await settle(p); assert(!await p.locator('.week-offer').count())
   await p.reload({waitUntil:'networkidle'}); await settle(p); await p.locator('.week-bars').waitFor(); assert(!await p.locator('.week-offer').count())
   await p.locator('.week-bar').filter({hasText:'Mon'}).click(); await settle(p); assert(/2026-12-28/.test(p.url()),p.url())}),
 ()=>run('dated',P(390),'bubbly','day',{rows:{tasks:tk.map(t=>t.title.startsWith('Project')?{...t,due_at:t.scheduled_start}:t),calendar_events:ev}},async(p,s,l)=>{
   const c=await p.locator('.week-offer').innerText(); console.log('dated:',c.replace(/\n/g,' / ')); assert(/Its due date moves/.test(c))
   await p.locator('.week-offer button').first().click(); await settle(p); const n=await names(p); console.log(n.join(' | ')); assert(!n.some(x=>/Tuesday/.test(x)&&/overloaded/.test(x)))}),
 ()=>run('morning',P(390),'bubbly','day',{route:'/today?ritual=morning',rows:{tasks:tk,calendar_events:ev.filter(e=>e.id!==uid('e',31))}},async(p,s,l)=>{
   const d=p.getByRole('dialog',{name:/Plan my day/}); await d.locator('.week-bars').waitFor()
   console.log('morning before',await d.locator('.rt-wl').innerText(),(await names(p))[0]); const star=d.getByRole('button',{name:/Problem set|Project report/}).filter({has:p.locator('svg,img')}).first(); console.log('stars',await d.getByRole('button',{name:/star|pick/i}).evaluateAll(b=>b.map(e=>e.getAttribute('aria-label')))); await d.locator('.week-bars').scrollIntoViewIfNeeded(); await p.waitForTimeout(600); await snap(p,l)}),
 ()=>run('morningdesk',D,'bubbly','day',{route:'/today?ritual=morning'},async(p,s,l)=>{
   await p.getByRole('dialog',{name:/Plan my day/}).locator('.week-bars').waitFor(); await snap(p,l)}),
 ()=>run('evening',P(390),'bubbly','night',{route:'/today?ritual=evening',clock:at(28,21)},async(p,s,l)=>{
   const d=p.getByRole('dialog',{name:/Shut down/}); await d.locator('.week-bars').waitFor(); await d.locator('.week-bars').scrollIntoViewIfNeeded(); console.log('evening',(await names(p)).slice(0,3).join(' | ')); await snap(p,l)}),
 ()=>run('todayover',P(390),'bubbly','day',{route:'/today',clock:at(29,9)},async(p,s,l)=>{await snap(p,l,true); console.log('today:',(await p.locator('.tp-pt').first().innerText()),'|',await p.locator('.tp-over').count())}),
 ()=>run('todaydesk',D,'bubbly','day',{route:'/today',clock:at(29,9)},async(p,s,l)=>{console.log('desk today:',await p.locator('.td-label-note').allInnerTexts()); await snap(p,l)}),
 ()=>run('ammove',P(390),'bubbly','day',{route:'/today?ritual=morning',clock:at(29,8)},async(p,s,l)=>{
   const d=p.getByRole('dialog',{name:/Plan my day/}); const o=d.locator('.week-offer'); await o.waitFor(); await o.scrollIntoViewIfNeeded(); await p.waitForTimeout(600); await snap(p,l)
   console.log('ammove:',(await o.innerText()).replace(/\n+/g,' / '),'|| foot',(await d.locator('.rt-wl').innerText()).replace(/\n+/g,' / '))
   await o.locator('button').first().click(); await settle(p); const n=await names(p); console.log('ammove after',n[0]); assert(!/9\.5/.test(n[0]))
   await p.getByRole('button',{name:'Undo'}).click(); await settle(p); assert(/9\.5/.test((await names(p))[0]))}),
 ()=>run('draft',P(390),'bubbly','day',{route:'/today?ritual=morning',rows:{tasks:[...tk,{...W(7,'Loose reading',27,8,0,10,0),due_at:null,scheduled_start:null,scheduled_end:null}],calendar_events:ev}},async(p,s,l)=>{
   const d=p.getByRole('dialog',{name:/Plan my day/}); await d.locator('.week-bars').waitFor(); const a=(await names(p))[0], w=s.writes.length
   await d.getByRole('searchbox').fill('Loose'); await settle(p); await d.locator('[id*="'+uid('1',7)+'"]').first().getByRole('button',{name:/star|top 3|pick/i}).first().click(); await settle(p); const b=(await names(p))[0]
   console.log('draft',a,'->',b,'task writes',s.writes.slice(w).filter(x=>x.table==='tasks').length); assert(/7 hours/.test(b)); assert.equal(s.writes.slice(w).filter(x=>x.table==='tasks').length,0)}),
 ()=>run('big360',P(360),'bubbly','day',{prefs:{kf_style:'bubbly',kf_ui_scale:'1.3'}},async(p,s,l)=>{await p.addStyleTag({content:'.week-plan,.week-offer{--fs-meta:22px;--fs-body-s:28px}'});await p.waitForTimeout(200);const r=await p.locator('.week-bars').boundingBox();assert(r.x>=0&&r.x+r.width<=361,JSON.stringify(r));await snap(p,l,true)}),
]
for(let i=0;i<jobs.length;i+=5) await Promise.all(jobs.slice(i,i+5).map(j=>j()))
await browser.close(); process.exit(failures?1:0)