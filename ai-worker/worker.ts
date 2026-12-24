// Runs the AI models for the edge functions (supabase/functions/_shared/llm.ts), on Workers AI's free
// daily allowance. It holds no key: a caller sends the signed-in user's own token, and only a token this
// project signed for a real account is answered. Two models, nothing logged, nothing kept.
//
// ponytail: the daily caps live in the edge functions (quota.ts), so a signed-in user who called this
// directly would meet only the per-minute limit. Worst case the free allowance is used up for the day
// and Groq takes over; put a daily count here if that ever happens.
interface Env {
  AI: { run(model: string, input: Record<string, unknown>): Promise<unknown> }
  PER_USER: { limit(o: { key: string }): Promise<{ success: boolean }> }
  ISSUER: string
}

const TEXT = '@cf/google/gemma-4-26b-a4b-it'
const SPEECH = '@cf/openai/whisper-large-v3-turbo'
const TEXT_FIELDS = ['messages', 'tools', 'tool_choice', 'parallel_tool_calls', 'response_format', 'temperature']
const MAX_TOKENS = 2048
const MAX_BODY = 28 * 1024 * 1024 // transcribe takes 20 MB, a third more as base64

const fail = (status: number, code: number | string) => Response.json({ errors: [{ code }] }, { status })
const bytes = (part: string) => Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const json = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part))) as Record<string, unknown>

let keys: { at: number; list: (JsonWebKey & { kid?: string })[] } | null = null
async function keyFor(kid: unknown, issuer: string): Promise<JsonWebKey | undefined> {
  const find = () => keys?.list.find((k) => k.kid === kid && k.kty === 'EC')
  const age = keys ? Date.now() - keys.at : Infinity
  // Hourly; sooner for a key it hasn't seen (rotated), but not on every made-up one.
  if (age > 3_600_000 || (!find() && age > 60_000)) {
    const res = await fetch(`${issuer}/.well-known/jwks.json`)
    if (!res.ok) throw new Error('jwks')
    keys = { at: Date.now(), list: ((await res.json()) as { keys: JsonWebKey[] }).keys }
  }
  return find()
}

/** The account id behind a token, or null: signed by this project (ES256 only), current, a real account. */
async function userOf(req: Request, issuer: string): Promise<string | null> {
  const parts = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1].split('.')
  if (parts?.length !== 3) return null
  let head, claims, signature
  try {
    head = json(parts[0])
    claims = json(parts[1])
    signature = bytes(parts[2])
  } catch {
    return null
  }
  if (head.alg !== 'ES256') return null
  const jwk = await keyFor(head.kid, issuer)
  if (!jwk) return null
  const alg = { name: 'ECDSA', namedCurve: 'P-256' }
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, alg, false, ['verify'])
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, signed))) return null
  const ok =
    claims.iss === issuer && claims.aud === 'authenticated' && claims.role === 'authenticated' && claims.is_anonymous !== true &&
    typeof claims.exp === 'number' && claims.exp * 1000 > Date.now() && typeof claims.sub === 'string' && claims.sub !== ''
  return ok ? (claims.sub as string) : null
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname
    if (req.method !== 'POST' || (path !== '/text' && path !== '/speech')) return fail(404, 'not_found')
    let user: string | null
    try {
      user = await userOf(req, env.ISSUER)
    } catch {
      return fail(503, 'auth_unavailable')
    }
    if (!user) return fail(401, 'unauthorized')
    if (!(await env.PER_USER.limit({ key: user })).success) return fail(429, 'too_fast')
    if (Number(req.headers.get('Content-Length') ?? Infinity) > MAX_BODY) return fail(413, 'too_large')

    let body: Record<string, unknown>
    try {
      body = (await req.json()) as Record<string, unknown>
      if (!body || typeof body !== 'object') throw new Error()
    } catch {
      return fail(400, 'bad_request')
    }
    try {
      if (path === '/speech') {
        if (typeof body.audio !== 'string') return fail(400, 'bad_request')
        const heard = (await env.AI.run(SPEECH, { audio: body.audio })) as { text?: unknown }
        return Response.json({ text: heard.text })
      }
      const input: Record<string, unknown> = Object.fromEntries(TEXT_FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]))
      input.max_completion_tokens = Math.min(Number(body.max_completion_tokens) || MAX_TOKENS, MAX_TOKENS)
      // Thinking is on by default and spends the daily allowance on words nobody reads.
      input.chat_template_kwargs = { enable_thinking: false }
      return Response.json(await env.AI.run(TEXT, input))
    } catch (e) {
      // "3036: …" = the day's free allowance is used up, "3040: …" = busy. Only the number goes back:
      // the rest of the message can quote what was sent.
      const code = /\b(\d{4}):/.exec(e instanceof Error ? e.message : '')?.[1]
      return fail(code === '3036' || code === '3040' ? 429 : 502, code ? Number(code) : 'ai_failed')
    }
  },
}
