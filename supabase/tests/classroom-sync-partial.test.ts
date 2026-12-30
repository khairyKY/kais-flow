// Exercise the real sync handler with in-memory Google and database responses.
const BASE = 'http://127.0.0.1:9999'
const USER = '00000000-0000-4000-8000-000000000001'
const PRIOR = '2026-11-01T10:00:00.000Z'
const COURSES = [{ id: 'physics', name: 'Physics' }, { id: 'math', name: 'Math' }]

for (const [key, value] of Object.entries({
  SUPABASE_URL: BASE,
  SUPABASE_SERVICE_ROLE_KEY: 'test-service',
  SUPABASE_ANON_KEY: 'test-anon',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
})) Deno.env.set(key, value)

let sync: (request: Request) => Promise<Response>
Object.defineProperty(Deno, 'serve', { value: (handler: typeof sync) => { sync = handler } })

const equal = (actual: unknown, expected: unknown) => {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, got ${String(actual)}`)
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const row = { user_id: USER, updated_at: PRIOR, data: { refresh_token: 'test-refresh', chosen: ['physics', 'math'], courses: COURSES, domain_id: 'domain', status: 'ok', synced_at: PRIOR } }
let remainingFailures = 2
let trashedCourse = ''
const updated: string[] = []
const taskStatus = new Map([['physics', 'todo'], ['math', 'todo']])
let saved = row.data as typeof row.data & { skipped_courses?: number; course_list_unavailable?: boolean }

globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  if (url.href === 'https://oauth2.googleapis.com/token') return Promise.resolve(json({ access_token: 'test-access' }))
  if (url.hostname === 'classroom.googleapis.com') {
    if (url.pathname === '/v1/courses') return Promise.resolve(json({ courses: COURSES.map(c => ({ ...c, courseState: 'ACTIVE' })) }))
    const course = url.pathname.split('/')[3]
    if (url.pathname.endsWith('/courseWork')) return Promise.resolve(json({ courseWork: [{ id: 'w1', title: 'Homework', state: 'PUBLISHED' }] }))
    if (url.pathname.endsWith('/studentSubmissions')) {
      if (course === 'physics' && remainingFailures > 0) {
        remainingFailures--
        return Promise.resolve(json({ error: 'mock outage' }, 503))
      }
      return Promise.resolve(json({ studentSubmissions: [{ courseWorkId: 'w1', state: 'TURNED_IN' }] }))
    }
  }
  if (url.origin === BASE) {
    switch (url.pathname) {
      case '/auth/v1/user': return Promise.resolve(json({ id: USER }))
      case '/rest/v1/integrations_store':
        if (method === 'PATCH') {
          saved = JSON.parse(String(init?.body)).data
          return Promise.resolve(json([]))
        }
        return Promise.resolve(json({ ...row, data: saved }))
      case '/rest/v1/app_settings': return Promise.resolve(json({ timezone: 'Africa/Cairo' }))
      case '/rest/v1/domains': return Promise.resolve(json({ id: 'domain' }))
      case '/rest/v1/projects': {
        const course = url.searchParams.get('external_ref->>id')?.slice(3)
        return Promise.resolve(json([{ id: 'project', deleted_at: course === trashedCourse ? PRIOR : null }]))
      }
      case '/rest/v1/tasks': {
        if (method === 'PATCH') {
          const id = url.searchParams.get('id')?.slice(3) ?? ''
          equal(JSON.parse(String(init?.body)).status, 'done')
          updated.push(id)
          taskStatus.set(id, 'done')
          return Promise.resolve(json([{ id }]))
        }
        equal(method, 'GET')
        const course = url.searchParams.get('external_ref->>course_id')?.slice(3) ?? ''
        return Promise.resolve(json([{ id: course, title: 'Homework', due_at: null, someday: true, deleted_at: null, status: taskStatus.get(course), external_ref: { id: `${course}/w1`, course_id: course } }]))
      }
      case '/rest/v1/activity_log': return Promise.resolve(json([]))
    }
  }
  throw new Error(`Unexpected request: ${method} ${url.origin}${url.pathname}`)
}

await import('../functions/classroom-sync/index.ts')

function runSync() {
  return sync(new Request(`${BASE}/functions/v1/classroom-sync`, {
    method: 'POST',
    headers: { authorization: 'Bearer test-user', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'sync' }),
  }))
}

Deno.test('a failed submissions read marks the run partial, leaves that course alone, and recovers on retry', async () => {
  const partial = await runSync()
  equal(partial.status, 200)
  const first = await partial.json()
  equal(first.courses, 1)
  equal(first.skippedCourses, 1)
  equal(first.done, 1)
  equal(saved.synced_at, PRIOR)
  equal(saved.skipped_courses, 1)
  equal(taskStatus.get('physics'), 'todo')
  equal(updated.join(','), 'math')

  remainingFailures = 1
  const recovery = await runSync()
  equal(recovery.status, 200)
  const next = await recovery.json()
  equal(next.courses, 2)
  equal(next.skippedCourses, 0)
  equal(next.done, 1)
  equal(saved.skipped_courses, 0)
  equal(saved.synced_at === PRIOR, false)
  equal(updated.join(','), 'math,physics')
})

Deno.test('a course whose project is in Trash is left alone without marking the run partial', async () => {
  trashedCourse = 'physics'
  remainingFailures = 0
  saved = { ...saved, synced_at: PRIOR }
  const res = await runSync()
  equal(res.status, 200)
  const out = await res.json()
  equal(out.courses, 1)
  equal(out.skippedCourses, 0)
  equal(saved.skipped_courses, 0)
  equal(saved.synced_at === PRIOR, false)
})
