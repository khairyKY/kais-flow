// The one door to an AI model (Kai 2026-12-23): Cloudflare Workers AI first, Groq when Cloudflare is
// out for the day, busy, down, or answers with something unusable. Both are free, neither trains on
// what it is sent, neither keeps it.
//
// Cloudflare is our own small Worker (ai-worker/), on Kai's account. There is no key: it takes the
// signed-in user's token, the same one the function was called with. Setting the function secret
// CLOUDFLARE_AI=off sends everything to Groq.
//
// Why: Groq's free plan fell to 100 requests a day per model in Dec 2026. Workers AI gives 10,000
// neurons a day (reset 00:00 UTC) and on the Workers Free plan it answers 429 past that — it never bills.
//
// Pure — no Deno APIs, the env is passed in — so the app's vitest runs it (app/src/features/chat/llm.test.ts).
import { aiFailure, errorKind } from './groqLog.ts'

export type Env = (name: string) => string | undefined
export type TextKind = 'chat' | 'parse' | 'vision'

export interface Provider {
  name: 'cloudflare' | 'groq'
  url: string
  key: string
  model: string
  /** What only this provider or model understands. */
  extra: Record<string, unknown>
  /** Give up and move on after this long; none = the function's own wall clock. */
  timeoutMs?: number
}

const AI_WORKER = 'https://kais-flow-ai.khairyshhn1.workers.dev'
const GROQ_MODELS: Readonly<Record<TextKind, string>> = {
  chat: 'openai/gpt-oss-120b',
  // A small model is plenty for one capture → JSON, and each Groq model has its own daily budget.
  parse: 'openai/gpt-oss-20b',
  // Groq's image-input model: reads English and Arabic handwriting.
  vision: 'qwen/qwen3.8-27b',
}

export const cloudflareOn = (env: Env): boolean => env('CLOUDFLARE_AI') !== 'off'

/** Who to ask for `kind`, in order. `userToken` is the caller's own sign-in; only our Worker gets it. */
export function providers(kind: TextKind, env: Env, userToken: string): Provider[] {
  const out: Provider[] = []
  const K = kind.toUpperCase()
  if (cloudflareOn(env)) {
    out.push({
      name: 'cloudflare',
      url: `${AI_WORKER}/text`,
      key: userToken,
      model: 'gemma-4', // the Worker picks the model itself (ai-worker/worker.ts)
      // The chat plans every change in one `propose` call.
      extra: kind === 'chat' ? { parallel_tool_calls: false } : {},
      timeoutMs: kind === 'vision' ? 40_000 : 20_000,
    })
  }
  const key = env('GROQ_API_KEY')
  if (key) {
    const models = [env(`GROQ_${K}_MODEL`) ?? GROQ_MODELS[kind]]
    const second = kind === 'vision' ? env('GROQ_VISION_MODEL_FALLBACK') : undefined
    if (second) models.push(second)
    for (const model of models) {
      out.push({
        name: 'groq',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key,
        model,
        // Reasoning tokens spend the same daily budget as the answer. Other models reject these fields.
        extra: model.startsWith('openai/gpt-oss')
          ? { reasoning_effort: 'low' }
          : model.startsWith('qwen/')
            ? { reasoning_effort: 'low', reasoning_format: 'hidden' }
            : {},
      })
    }
  }
  return out
}

export interface Message extends Record<string, unknown> {
  content?: string | null
  tool_calls?: { id: string; function: { name: string; arguments: string } }[]
}

/** `status` is the last provider's: 429 = out of allowance, 422 = answered, but not usably, 504 = no answer. */
export type Completion<T> = { ok: true; value: T } | { ok: false; status: number; retryAfter: string | null }

/**
 * Asks each of `list` in turn until one gives an answer `accept` takes (it throws to refuse).
 * Only statuses, error codes and class names are logged — never a body or a message (legal C7).
 */
export async function complete<T>(
  list: readonly Provider[],
  body: Record<string, unknown> | ((p: Provider) => Promise<Record<string, unknown>>),
  accept: (m: Message) => T,
): Promise<Completion<T>> {
  let failed: Completion<T> = { ok: false, status: 503, retryAfter: null }
  for (const p of list) {
    try {
      const fields = typeof body === 'function' ? await body(p) : body
      const res = await fetch(p.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: p.model, ...fields, ...p.extra }),
        ...(p.timeoutMs ? { signal: AbortSignal.timeout(p.timeoutMs) } : {}),
      })
      if (!res.ok) {
        failed = { ok: false, status: res.status, retryAfter: res.headers.get('retry-after') }
        console.error(`ai: ${p.name}`, await aiFailure(res))
        continue
      }
      const message = ((await res.json()) as { choices?: { message?: Message }[] }).choices?.[0]?.message ?? {}
      try {
        return { ok: true, value: accept(message) }
      } catch (e) {
        failed = { ok: false, status: 422, retryAfter: null }
        console.error(`ai: ${p.name} unusable answer`, errorKind(e))
      }
    } catch (e) {
      failed = { ok: false, status: 504, retryAfter: null }
      console.error(`ai: ${p.name} no answer`, errorKind(e))
    }
  }
  return failed
}

/** The JSON object in an answer (some models fence it even in JSON mode). Throws when there is none. */
export function jsonAnswer(m: Message): unknown {
  return JSON.parse((m.content ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
}

/** Bytes as base64, in chunks: spreading a whole recording into one call overflows the stack. */
export function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A recording → its words, or null when nobody could take it. The same Whisper model at both. */
export async function speechToText(file: File, env: Env, userToken: string): Promise<string | null> {
  const key = env('GROQ_API_KEY')
  let heard: string | null = null
  if (cloudflareOn(env)) {
    try {
      const res = await fetch(`${AI_WORKER}/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: base64(new Uint8Array(await file.arrayBuffer())) }),
        signal: AbortSignal.timeout(40_000),
      })
      if (res.ok) {
        const text = ((await res.json()) as { text?: unknown }).text
        if (typeof text === 'string') heard = text
        // No words at all may be silence, or a recording it couldn't open: let the backup listen too.
        if (heard?.trim()) return heard
      } else console.error('ai: cloudflare speech', await aiFailure(res))
    } catch (e) {
      console.error('ai: cloudflare speech no answer', errorKind(e))
    }
  }
  if (!key) return heard
  try {
    const form = new FormData()
    form.append('file', file, file.name || 'audio.webm')
    form.append('model', env('GROQ_STT_MODEL') ?? 'whisper-large-v3-turbo')
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form })
    if (res.ok) return ((await res.json()) as { text?: string }).text ?? ''
    console.error('ai: groq speech', await aiFailure(res))
  } catch (e) {
    console.error('ai: groq speech no answer', errorKind(e))
  }
  return heard
}
