// What a function log may say about a failed AI call (legal review 2026-10-29, finding C7): the HTTP
// status and the provider's short error kind (`error.code` / `error.type`, e.g. "rate_limit_exceeded"), never the
// body or message. Groq's error bodies can echo what the user sent (a `failed_generation` holds the model's
// output), and a JSON.parse error on its answer quotes the answer, so neither may reach the logs.

/** "429 rate_limit_exceeded" (Groq) or "429 3036" (Cloudflare: the day's allowance is used up) — reads
 * (and drops) the body, keeping only the error code or type. */
export async function aiFailure(res: Response): Promise<string> {
  let kind = 'unknown'
  try {
    type Err = { code?: unknown; type?: unknown }
    const body = (await res.json()) as { error?: Err; errors?: Err[] } | null
    const err = body?.error ?? body?.errors?.[0]
    const code = typeof err?.code === 'number' ? String(err.code) : err?.code
    const k = typeof code === 'string' ? code : typeof err?.type === 'string' ? err.type : null
    // ponytail: these codes are numbers or short snake_case words; anything else is treated as content and dropped.
    if (k && /^[a-z0-9_]{1,64}$/.test(k)) kind = k
  } catch {
    kind = 'unreadable'
  }
  return `${res.status} ${kind}`
}

/** A caught error, for a log line: its class name ("SyntaxError", "TypeError") and, for a database error,
 * its code ("23503") — never its message, which can quote a value or an AI answer. */
export function errorKind(e: unknown): string {
  const code = e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(e.code) ? ` ${e.code}` : ''
  return (e instanceof Error ? e.name : typeof e) + code
}
