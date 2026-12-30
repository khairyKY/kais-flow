// Runs the real OAuth callback against in-memory Google and database responses.
// No live credentials or database access; unexpected network requests fail.
import { signState } from '../functions/_shared/google.ts'

Deno.env.set('SUPABASE_URL', 'http://127.0.0.1:9999')
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key')
Deno.env.set('SUPABASE_ANON_KEY', 'test-anon-key')
Deno.env.set('GOOGLE_CLIENT_ID', 'test-client')
Deno.env.set('GOOGLE_CLIENT_SECRET', 'test-secret')
let callback: (req: Request) => Promise<Response>
Object.defineProperty(Deno, 'serve', { value: (handler: typeof callback) => { callback = handler } })
let scope: string | undefined
let writes = 0
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.href === 'https://oauth2.googleapis.com/token') return Promise.resolve(json({ access_token: 'test-access', refresh_token: 'test-refresh', scope }))
  if (url.hostname === 'classroom.googleapis.com' && url.pathname === '/v1/courses') return Promise.resolve(json({ courses: [{ id: 'course-1', name: 'Physics', courseState: 'ACTIVE' }] }))
  if (url.origin === 'http://127.0.0.1:9999' && url.pathname === '/rest/v1/integrations_store') {
    if (init?.method === 'POST') writes++
    return Promise.resolve(json([]))
  }
  throw new Error(`Unexpected network call: ${url.origin}${url.pathname}`)
}
await import('../functions/classroom-connect/index.ts')
const canonical = 'https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.me.readonly'

for (const [name, granted, expected] of [
  ['canonical courses + coursework grant connects', canonical, 'connected'],
  ['actual Google courses + submissions alias grant connects', 'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly https://www.googleapis.com/auth/classroom.courses.readonly', 'connected'],
  ['submissions alias without courses is rejected', 'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly', 'scope_missing'],
  ['legacy additional submissions grant connects', canonical + ' https://www.googleapis.com/auth/classroom.student-submissions.me.readonly', 'connected'],
  ['missing coursework grant is rejected', 'https://www.googleapis.com/auth/classroom.courses.readonly', 'scope_missing'],
  ['missing courses grant is rejected', 'https://www.googleapis.com/auth/classroom.coursework.me.readonly', 'scope_missing'],
  ['absent scopes are rejected', undefined, 'scope_missing'],
] as const) {
  Deno.test(name, async () => {
    scope = granted
    writes = 0
    const state = await signState({ u: '00000000-0000-4000-8000-000000000001', r: 'https://kais-flow.kaidagoat.workers.dev', e: Date.now() + 60_000 }, 'test-secret')
    const response = await callback(new Request(`http://127.0.0.1:9999/functions/v1/classroom-connect?code=test-code&state=${state}`))
    const location = new URL(response.headers.get('location')!)
    const result = location.searchParams.get('reason') ?? location.searchParams.get('classroom')
    if (response.status !== 302 || result !== expected) throw new Error(`Expected ${expected}, got ${response.status} ${result}`)
    if (writes !== (expected === 'connected' ? 1 : 0)) throw new Error(`Unexpected database writes: ${writes}`)
  })
}
