import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../../../ai-worker/worker.ts'

// The AI Worker is on the open internet: only a token this project signed for a real account gets in.
const ISSUER = 'https://proj.test/auth/v1'
const b64 = (d: string | ArrayBuffer) =>
  btoa(typeof d === 'string' ? d : String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const pair = () => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>
const good = () => ({ iss: ISSUER, aud: 'authenticated', role: 'authenticated', sub: 'u1', is_anonymous: false, exp: Date.now() / 1000 + 600 })
let ours: CryptoKeyPair
let theirs: CryptoKeyPair
async function token(claims: object, by = ours, head: object = { alg: 'ES256', kid: 'k1' }) {
  const signed = `${b64(JSON.stringify(head))}.${b64(JSON.stringify(claims))}`
  return `${signed}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, by.privateKey, new TextEncoder().encode(signed)))}`
}
const run = vi.fn()
const limit = vi.fn()
const env = { AI: { run }, PER_USER: { limit }, ISSUER }
const call = (jwt: string, body: unknown = { messages: [] }, path = '/text') => {
  const text = JSON.stringify(body)
  return worker.fetch(new Request(`https://ai.test${path}`, { method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Length': String(text.length) }, body: text }), env)
}

beforeAll(async () => {
  ours = await pair()
  theirs = await pair()
  const jwk = { ...(await crypto.subtle.exportKey('jwk', ours.publicKey)), kid: 'k1' }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ keys: [jwk] })))
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  run.mockReset().mockResolvedValue({ choices: [] })
  limit.mockReset().mockResolvedValue({ success: true })
})

describe('who gets in', () => {
  it('a signed-in user', async () => {
    expect((await call(await token(good()))).status).toBe(200)
    expect(limit).toHaveBeenCalledWith({ key: 'u1' })
  })
  it.each([
    ['nothing', async () => ''],
    ['not a token', async () => 'a.b.c'],
    ['signed by someone else', () => token(good(), theirs)],
    ['alg none', async () => `${b64('{"alg":"none","kid":"k1"}')}.${b64(JSON.stringify(good()))}.`],
    ['HS256', () => token(good(), ours, { alg: 'HS256', kid: 'k1' })],
    ['an unknown key', () => token(good(), ours, { alg: 'ES256', kid: 'k2' })],
    ['expired', () => token({ ...good(), exp: Date.now() / 1000 - 5 })],
    ['no expiry', () => token({ ...good(), exp: undefined })],
    ['another project', () => token({ ...good(), iss: 'https://other.test/auth/v1' })],
    ['the public key of the app', () => token({ ...good(), role: 'anon' })],
    ['an anonymous sign-in', () => token({ ...good(), is_anonymous: true })],
  ])('not %s', async (_what, make) => {
    expect((await call(await make())).status).toBe(401)
    expect(run).not.toHaveBeenCalled()
  })
  it('not claims changed after signing', async () => {
    const [h, , s] = (await token(good())).split('.')
    expect((await call(`${h}.${b64(JSON.stringify({ ...good(), sub: 'u2' }))}.${s}`)).status).toBe(401)
  })
  it('not too often', async () => {
    limit.mockResolvedValue({ success: false })
    expect((await call(await token(good()))).status).toBe(429)
    expect(run).not.toHaveBeenCalled()
  })
})

it('the caller cannot pick the model, turn thinking on or ask for a huge answer', async () => {
  await call(await token(good()), { model: '@cf/big', messages: [1], max_completion_tokens: 99999, chat_template_kwargs: { enable_thinking: true }, stream: true })
  expect(run).toHaveBeenCalledWith('@cf/google/gemma-4-26b-a4b-it', { messages: [1], max_completion_tokens: 2048, chat_template_kwargs: { enable_thinking: false } })
})

it('speech goes to Whisper; other addresses are closed', async () => {
  run.mockResolvedValue({ text: 'hi', segments: [] })
  expect(await (await call(await token(good()), { audio: 'AQID' }, '/speech')).json()).toEqual({ text: 'hi' })
  expect((await call(await token(good()), {}, '/speech')).status).toBe(400)
  expect((await call(await token(good()), {}, '/other')).status).toBe(404)
})

it('a used-up day is a 429 with the code, and never the words', async () => {
  run.mockRejectedValue(new Error('3036: dear diary'))
  const res = await call(await token(good()))
  expect([res.status, await res.text()]).toEqual([429, '{"errors":[{"code":3036}]}'])
  run.mockRejectedValue(new Error('dear diary'))
  expect(await (await call(await token(good()))).text()).toBe('{"errors":[{"code":"ai_failed"}]}')
})
