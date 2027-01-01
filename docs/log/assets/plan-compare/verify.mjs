// Plan, do, compare on the real app with a mocked backend (garden/verify.mjs recipe).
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
const lateTask = task(1, 'Read the chapter 📚', at(26, 21), at(26, 22), { area_id: area.id, project_id: null, top3: false, top3_rank: null })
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
const draft = (page) => page.getByRole('dialog', { name: /blocks? slipped/ })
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
  const context = await browser.newContext({ ...viewport, deviceScaleFactor: 1, timezoneId: 'Africa/Cairo', locale: 'en-US', reducedMotion: 'reduce' })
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

async function shutdown(page, _, label) {
  const dialog = page.getByRole('dialog', { name: /^Shut down/ })
  const toggle = dialog.getByRole('button', { name: /Planned 1h 30m · Focused 2h/ })
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await waitText(dialog, '2h focused')
  assert(!await dialog.locator('.rt-time-row').count())
  await checkOverflow(page)
  await shot(page, `${label}-closed`)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await waitText(dialog.locator('.rt-time-list'), 'worked on')
  assert.equal(await dialog.locator('.rt-time-row').count(), 2)
  await shot(page, `${label}-open`)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
}

async function today(page, state, label) {
  await waitText(offer(page), '2 blocks slipped')
  await shot(page, `${label}-offer`)
  await fit(page).click()
  await draft(page).waitFor()
  await checkOverflow(page)
  await shot(page, `${label}-draft`)
  await page.keyboard.press('Escape')
  await draft(page).waitFor({ state: 'hidden' })
  assert.equal(await fit(page).evaluate((button) => button === document.activeElement), true)
  await fit(page).click()
  const remaining = draft(page).locator('.slipped-row').filter({ hasText: tasks[1].title })
  const proposed = await remaining.locator('.slipped-row-time').innerText()
  await draft(page).getByRole('checkbox', { name: new RegExp(`^Move ${tasks[0].title} to`) }).click()
  await waitText(draft(page), 'Left out · stays where it was')
  assert.equal(await remaining.locator('.slipped-row-time').innerText(), proposed)
  assert.equal(calendarWrites(state).length, 0)
  await draft(page).getByRole('button', { name: 'Apply (1)' }).click()
  const secondTo = [blocks[1].id, at(27, 15, 30), at(27, 16)]
  const secondFrom = [blocks[1].id, blocks[1].starts_at, blocks[1].ends_at]
  await expectWrites(page, state, [secondTo])
  await waitText(page, 'Moved 1 block')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expectWrites(page, state, [secondTo, secondFrom])
  await waitText(offer(page), '2 blocks slipped')

  await fit(page).click()
  // A block left out before opens unticked: it comes along only when it is ticked again.
  await draft(page).getByRole('checkbox', { name: new RegExp(`^Move ${tasks[0].title} to`) }).click()
  await draft(page).getByRole('button', { name: 'Apply (2)' }).click()
  const firstTo = [blocks[0].id, at(27, 14, 30), at(27, 15, 30)]
  const firstFrom = [blocks[0].id, blocks[0].starts_at, blocks[0].ends_at]
  await expectWrites(page, state, [secondTo, secondFrom, firstTo, secondTo])
  await waitText(page, 'Moved 2 blocks')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expectWrites(page, state, [secondTo, secondFrom, firstTo, secondTo, secondFrom, firstFrom])
  await offer(page).getByRole('button', { name: 'Not now' }).click()
  await offer(page).waitFor({ state: 'hidden' })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction((uid) => JSON.parse(localStorage.getItem(`kf-slipped-blocks:${uid}`) ?? '[]').length === 2, userId)
  assert.equal(await offer(page).count(), 0)
}

async function weeklyCard(page, _, label) {
  const card = weekly(page)
  await waitText(card, 'Runs long: Studying')
  await waitText(card, 'planned 1h, took 1h 30m')
  await waitText(card, 'Everything else')
  await waitText(card, '2h')
  await shot(page, label)
}

try {
  // Run one context at a time so failures cannot leave more than two pages open.
  for (const [device, viewport] of views.filter(([name]) => !process.env.ONLY || process.env.ONLY === name)) {
    const check = (name, options, run) => scenario(device, viewport, name, options, run)
    for (const theme of ['day', 'night']) {
      await check('shutdown', { theme, route: '/today?ritual=evening', rows: { time_entries: logged } }, shutdown)
      await check('today', { theme }, theme === 'day' ? today : async (page, _, label) => {
        await fit(page).waitFor()
        await shot(page, `${label}-offer`)
        await fit(page).click()
        await draft(page).waitFor()
        await shot(page, `${label}-draft`)
      })
      await check('weekly', { theme, route: '/weekly-review', rows: { time_entries: logged } }, weeklyCard)
    }
    await check('old-draft', {}, async (page, state) => {
      await fit(page).click()
      await draft(page).waitFor()
      await page.clock.fastForward(15 * 60_000)
      await draft(page).getByRole('button', { name: 'Apply (2)' }).click()
      await waitText(draft(page), 'Times updated')
      assert.deepEqual(calendarWrites(state), [])
    })
    await check('focus-logged', { rows: { time_entries: logged } }, async (page, state) => {
      await page.waitForFunction((id) => localStorage.getItem(`kf-slipped-blocks:${id}`) !== null, userId)
      assert(state.reads.has('time_entries'))
      assert.equal(await offer(page).count(), 0)
    })
    await check('tomorrow', { rows: { tasks: tasks.map((t) => ({ ...t, top3: false, top3_rank: null })), calendar_events: [...blocks, fullDayClass] } }, async (page, _, label) => {
      await waitText(offer(page), 'Today is full · draft proposes Tomorrow')
      await fit(page).click()
      await page.getByRole('dialog', { name: '2 blocks slipped' }).waitFor()
      await waitText(draft(page), 'Tomorrow 8:00')
      await shot(page, label)
    })
    await check('nothing-planned', { route: '/today?ritual=evening', rows: { calendar_events: [], tasks: [], time_entries: [entry(3, null, at(27, 13), 135)] } }, async (page, _, label) => {
      const dialog = page.getByRole('dialog', { name: /^Shut down/ })
      await waitText(dialog, 'Nothing planned · Focused 2h 15m')
      assert.equal(await dialog.getByRole('button', { name: /Nothing planned/ }).count(), 0)
      assert.equal(await offer(page).count(), 0)
      await shot(page, label)
    })
    await check('empty-week', { route: '/weekly-review', rows: { calendar_events: [], tasks: [] } }, async (page) => {
      await waitText(weekly(page), 'Nothing planned or focused yet this week.')
    })
    await check('past-midnight', { clock: midnight, route: '/today?ritual=evening', rows: {
      calendar_events: [taskEvent(lateTask, 0)], tasks: [lateTask], time_entries: [entry(5, null, at(27, 1), 25)],
    } }, async (page, _, label) => {
      const dialog = page.getByRole('dialog', { name: /^Shut down/ })
      await waitText(dialog, 'Planned 1h · Focused 25m')
      await waitText(dialog, '25m focused')
      await shot(page, label)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await waitText(offer(page), '1 block slipped')
      await fit(page).click()
      await waitText(draft(page), 'Today 8:00')
    })
  }
} finally {
  await browser.close()
}
process.exitCode = failures ? 1 : 0
