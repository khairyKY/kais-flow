import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64, complete, jsonAnswer, providers, speechToText, type Message } from '../../../../supabase/functions/_shared/llm.ts'

// The AI switch (2026-12-23): Cloudflare first, Groq behind it.
const WORKER = 'kais-flow-ai.khairyshhn1.workers.dev'
const env = (vars: Record<string, string>) => (k: string) => vars[k]
const both = env({ GROQ_API_KEY: 'gq' })
const answer = (message: Message) => Response.json({ choices: [{ message }] })
const usedUp = () => Response.json({ success: false, errors: [{ code: 3036, message: 'you wrote: dear diary' }] }, { status: 429 })
const text = (m: Message) => {
  if (!m.content) throw new Error('empty')
  return m.content
}

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const hosts = () => fetchMock.mock.calls.map(([url]) => new URL(url).hostname)
const sent = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body as string)

describe('providers', () => {
  it('Cloudflare goes first; CLOUDFLARE_AI=off leaves only Groq', () => {
    expect(providers('chat', env({ GROQ_API_KEY: 'gq', CLOUDFLARE_AI: 'off' }), 'user-jwt').map((p) => p.name)).toEqual(['groq'])
    for (const kind of ['chat', 'parse', 'vision'] as const) expect(providers(kind, both, 'user-jwt').map((p) => p.name)).toEqual(['cloudflare', 'groq'])
  })
  it('Groq’s model can be set per kind, and it keeps its opt-in second vision model', () => {
    const list = providers('vision', env({ GROQ_API_KEY: 'gq', GROQ_VISION_MODEL_FALLBACK: 'other' }), 'user-jwt')
    expect(list.map((p) => p.model)).toEqual(['gemma-4', 'qwen/qwen3.8-27b', 'other'])
  })
})

describe('complete', () => {
  it('stops at the first good answer', async () => {
    fetchMock.mockResolvedValueOnce(answer({ content: 'hi' }))
    expect(await complete(providers('chat', both, 'user-jwt'), { messages: [] }, text)).toEqual({ ok: true, value: 'hi' })
    expect(hosts()).toEqual([WORKER])
    expect(sent(0)).toMatchObject({ parallel_tool_calls: false })
  })

  it.each([
    ['is used up for the day', async () => usedUp()],
    ['cannot be reached', async () => Promise.reject(new TypeError('network: dear diary'))],
    ['answers with nothing usable', async () => answer({ content: '' })],
    ['refuses the token', async () => new Response('dear diary', { status: 401 })],
  ])('asks Groq when Cloudflare %s, and logs none of the words', async (_why, first) => {
    fetchMock.mockImplementationOnce(first).mockResolvedValueOnce(answer({ content: 'from groq' }))
    expect(await complete(providers('parse', both, 'user-jwt'), { messages: [] }, text)).toEqual({ ok: true, value: 'from groq' })
    expect(hosts()).toEqual([WORKER, 'api.groq.com'])
    expect(sent(1)).toEqual({ model: 'openai/gpt-oss-20b', messages: [], reasoning_effort: 'low' })
    expect(JSON.stringify(logged.mock.calls)).not.toContain('diary')
  })

  it('only our own Worker gets the user’s token; Groq gets its key', async () => {
    fetchMock.mockResolvedValueOnce(usedUp()).mockResolvedValueOnce(answer({ content: 'x' }))
    await complete(providers('chat', both, 'user-jwt'), { messages: [] }, text)
    expect(fetchMock.mock.calls.map(([, i]) => (i.headers as Record<string, string>).Authorization)).toEqual(['Bearer user-jwt', 'Bearer gq'])
  })

  it('both out: the last status and its retry-after', async () => {
    fetchMock.mockResolvedValueOnce(usedUp()).mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '7' } }))
    expect(await complete(providers('chat', both, 'user-jwt'), {}, text)).toEqual({ ok: false, status: 429, retryAfter: '7' })
  })

  it('no keys at all is a calm failure', async () => {
    expect(await complete(providers('chat', env({ CLOUDFLARE_AI: 'off' }), 'user-jwt'), {}, text)).toMatchObject({ ok: false, status: 503 })
  })
})

it('jsonAnswer reads plain and fenced JSON, and refuses prose', () => {
  expect(jsonAnswer({ content: '{"a":1}' })).toEqual({ a: 1 })
  expect(jsonAnswer({ content: '```json\n{"a":1}\n```' })).toEqual({ a: 1 })
  expect(() => jsonAnswer({ content: 'Sure!' })).toThrow()
  expect(() => jsonAnswer({ content: null })).toThrow()
})

it('base64 round-trips a recording longer than one chunk', () => {
  const bytes = Uint8Array.from({ length: 100_003 }, (_, i) => i % 256)
  expect(Uint8Array.from(atob(base64(bytes)), (c) => c.charCodeAt(0))).toEqual(bytes)
})

describe('speechToText', () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'a.webm')
  it('Cloudflare’s words are enough', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ text: 'gym at five' }))
    expect(await speechToText(file, both, 'user-jwt')).toBe('gym at five')
    expect(sent(0)).toEqual({ audio: 'AQID' })
    expect(hosts()).toHaveLength(1)
  })
  it('no words, or a failure: Groq listens too', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ text: ' ' })).mockResolvedValueOnce(Response.json({ text: 'heard' }))
    expect(await speechToText(file, both, 'user-jwt')).toBe('heard')
    fetchMock.mockResolvedValueOnce(usedUp()).mockResolvedValueOnce(Response.json({ text: 'heard' }))
    expect(await speechToText(file, both, 'user-jwt')).toBe('heard')
  })
  it('silence at Cloudflare and Groq down is silence; nobody answering is null', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ text: '' })).mockResolvedValueOnce(usedUp())
    expect(await speechToText(file, both, 'user-jwt')).toBe('')
    fetchMock.mockResolvedValueOnce(usedUp()).mockResolvedValueOnce(usedUp())
    expect(await speechToText(file, both, 'user-jwt')).toBeNull()
  })
})
