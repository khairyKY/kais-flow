// SEC-2: per-user daily AI allowance for the AI-backed functions (chat, transcribe,
// parse-capture). The AI keys are shared free-tier keys and signup is open, so requireUser()
// alone lets a handful of throwaway accounts use up the day's quota for everyone. Each call is
// counted in `ai_usage` (migration 0036) through `ai_usage_bump()`, which only the service role
// may execute, right after requireUser() and before the body is read or the AI is called.
// SCALE (migration 0040): the same call also counts it against a GLOBAL daily cap per kind, shared
// by every user, because 100 users within their own caps can still exhaust the shared keys together.
//
//   const allowance = await takeAiAllowance(auth.user.id, 'chat')
//   if (allowance === 'over') return dailyLimitResponse(req)
//
// What to do when the check itself can't run ('unavailable') is the caller's decision — see each
// function for why it fails open or closed.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { jsonResponse } from './cors.ts'
import { cloudflareOn } from './llm.ts'

export type AiKind = 'chat' | 'parse' | 'stt' | 'vision'

/** Calls per user per Cairo day (vision: pages read — Paper capture's "15 pages today"). Env
 * overrides are set by Kai as function secrets. */
export const DEFAULT_DAILY_LIMITS: Readonly<Record<AiKind, number>> = { chat: 40, parse: 100, stt: 30, vision: 15 }
const LIMIT_ENV: Readonly<Record<AiKind, string>> = {
  chat: 'AI_DAILY_LIMIT_CHAT',
  parse: 'AI_DAILY_LIMIT_PARSE',
  stt: 'AI_DAILY_LIMIT_STT',
  vision: 'AI_DAILY_LIMIT_VISION',
}

/**
 * Calls per Cairo day for ALL users together, kept under what the free plans hold so people see the
 * calm "used up" line instead of a provider's 429 (checked 2026-12-23):
 * - Cloudflare: 10,000 neurons a day. Estimates: a chat question ~60 (1–3 turns), a capture ~22, a 25 s
 *   recording ~20, a photographed page ~65. All four caps filled at once come to ~14K, so
 * - Groq takes the rest: 100 requests a day per model (200K tokens; Whisper also 7,200 audio-seconds).
 */
export const DEFAULT_GLOBAL_LIMITS: Readonly<Record<AiKind, number>> = { chat: 80, parse: 150, stt: 150, vision: 40 }
/** With CLOUDFLARE_AI=off: Groq's 100 a day, and one chat question can take three of them. */
export const GROQ_ONLY_LIMITS: Readonly<Record<AiKind, number>> = { chat: 33, parse: 90, stt: 90, vision: 40 }
const GLOBAL_LIMIT_ENV: Readonly<Record<AiKind, string>> = {
  chat: 'AI_GLOBAL_LIMIT_CHAT',
  parse: 'AI_GLOBAL_LIMIT_PARSE',
  stt: 'AI_GLOBAL_LIMIT_STT',
  vision: 'AI_GLOBAL_LIMIT_VISION',
}

// A hung database must not hang the request: past this the check counts as unavailable.
const CHECK_TIMEOUT_MS = 5000

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

// Created on first use: createClient throws on an empty key, and a missing key must surface as
// 'unavailable' on the call, not as a function that can't even boot.
let serviceClient: SupabaseClient | null = null
function quotaClient(): SupabaseClient {
  serviceClient ??= createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return serviceClient
}

/**
 * A limit from env `name`: a whole number ≥ 0, else `fallback`. 0 switches the kind off for
 * everyone (every call is over the limit). A typo'd value falls back to the default rather than
 * to "unlimited".
 */
function envLimit(name: string, fallback: number): number {
  const raw = Deno.env.get(name)?.trim()
  if (raw && /^\d+$/.test(raw)) return Number(raw)
  if (raw) console.warn(`${name}=${JSON.stringify(raw)} is not a whole number; using ${fallback}`)
  return fallback
}

/** The per-user limit for `kind`. */
export function dailyLimit(kind: AiKind): number {
  return envLimit(LIMIT_ENV[kind], DEFAULT_DAILY_LIMITS[kind])
}

/** The all-users limit for `kind`. */
export function globalLimit(kind: AiKind): number {
  const limits = cloudflareOn((k) => Deno.env.get(k)) ? DEFAULT_GLOBAL_LIMITS : GROQ_ONLY_LIMITS
  return envLimit(GLOBAL_LIMIT_ENV[kind], limits[kind])
}

export type Allowance = 'ok' | 'over' | 'unavailable'

/**
 * Counts this call against the user's allowance and the global one for today (Cairo) and says
 * whether it fits both. Over either is the same 'over' — the client's copy ("used up — refills
 * tomorrow") is true of both, so it needs no second wording.
 */
export async function takeAiAllowance(userId: string, kind: AiKind): Promise<Allowance> {
  const limit = dailyLimit(kind)
  try {
    const { data, error } = await quotaClient()
      .rpc('ai_usage_take', { p_user_id: userId, p_kind: kind, p_user_limit: limit })
      .abortSignal(AbortSignal.timeout(CHECK_TIMEOUT_MS))
      .single()
    const counts = data as { user_count?: unknown; global_count?: unknown } | null
    if (error || typeof counts?.user_count !== 'number') {
      console.error(`ai allowance check failed (${kind})`, error ?? `unexpected result ${JSON.stringify(data)}`)
      return 'unavailable'
    }
    if (counts.user_count > limit) return 'over'
    // global_count is null only past the per-user limit (not counted), which returned above.
    if (Number(counts.global_count) > globalLimit(kind)) {
      console.warn(`ai global daily cap reached (${kind})`)
      return 'over'
    }
    return 'ok'
  } catch (e) {
    console.error(`ai allowance check failed (${kind})`, e)
    return 'unavailable'
  }
}

/** The one over-the-limit answer the client recognises (features/capture/aiAllowance.ts). */
export function dailyLimitResponse(req: Request): Response {
  return jsonResponse(req, { error: 'daily_limit' }, 429)
}
