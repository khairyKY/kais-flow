// P2 AI capture: text -> structured parse (_shared/llm.ts; JSON mode + Zod validation).
import { z } from 'npm:zod@^4'
import { requireUser } from '../_shared/auth.ts'
import { errorKind } from '../_shared/groqLog.ts'
import { corsHeadersFor } from '../_shared/cors.ts'
import { complete, jsonAnswer, providers } from '../_shared/llm.ts'
import { dailyLimitResponse, takeAiAllowance } from '../_shared/quota.ts'
import { buildSystemPrompt } from './prompt.ts'

const RequestSchema = z.object({
  raw_text: z.string().min(1).max(4000),
  context: z.object({
    domains: z.array(z.object({ id: z.string(), name: z.string() })),
    projects: z.array(
      z.object({ id: z.string(), name: z.string(), domain_id: z.string().nullable() }),
    ),
    today: z.string(), // when the words were said (an ISO instant; a queued capture parses later)
    timezone: z.string(), // the user's app_settings.timezone, sent by the app
  }),
})

export const ParseResultSchema = z.object({
  kind: z.enum(['task', 'event', 'routine_idea', 'note', 'unknown']),
  cleaned_text: z.string(),
  title: z.string(),
  /** Notes beyond the title (Kai 2026-10-07: no "//" needed); null if none. */
  description: z.string().nullable().optional(),
  domain_id: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),
  due_at: z.string().nullable().optional(),
  /** due_at carries a time that was said (4am), not just a date — a timed capture becomes a calendar block. */
  has_time: z.boolean().nullable().optional(),
  duration_min: z.number().nullable().optional(),
  priority: z.number().nullable().optional(),
  reminder_offset_min: z.number().int().min(0).nullable().optional(),
  confidence: z.number().min(0).max(1),
})

// The prompt (priority / duration / description inferred from the wording) lives in ./prompt.ts.

type ParseResult = z.infer<typeof ParseResultSchema>

/** One round of asking; an answer that doesn't fit the schema counts as a failure (the next one is asked). */
const ask = (rawText: string, systemPrompt: string, userToken: string) =>
  complete(
    providers('parse', (k) => Deno.env.get(k), userToken),
    {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: rawText },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
    },
    (m): ParseResult => ParseResultSchema.parse(jsonAnswer(m)),
  )

function fallbackResult(rawText: string) {
  return {
    kind: 'unknown' as const,
    cleaned_text: rawText,
    title: rawText.slice(0, 80),
    description: null,
    domain_id: null,
    project_id: null,
    due_at: null,
    has_time: null,
    duration_min: null,
    priority: null,
    reminder_offset_min: null,
    confidence: 0,
  }
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  // FIX-0 / S3: a signed-in user, not merely the public anon key, before anything reaches the AI.
  const auth = await requireUser(req)
  if (auth instanceof Response) return auth

  // SEC-2: today's AI allowance, before the body is read or the AI is called.
  // Fails OPEN: if the allowance can't be checked ('unavailable'), the parse still runs. A capture
  // must never be lost or degraded by our own bookkeeping — and the client already files it to
  // the Inbox unparsed if this call fails, so failing closed would only cost the user their AI
  // filing during a blip while saving at most one small text call. Over the limit is different:
  // that 429 is a known state, and the client lands the capture in the Inbox as it does offline.
  const allowance = await takeAiAllowance(auth.user.id, 'parse')
  if (allowance === 'over') return dailyLimitResponse(req)

  let rawText = ''
  try {
    const body = RequestSchema.parse(await req.json())
    rawText = body.raw_text
    const systemPrompt = buildSystemPrompt(body.context)

    // One retry for a malformed answer or a blip — but not for a 429: that's the shared free
    // allowance, and a retry would only spend another call against it.
    let got = await ask(rawText, systemPrompt, auth.token)
    if (!got.ok && got.status !== 429) got = await ask(rawText, systemPrompt, auth.token)
    const result: ParseResult = got.ok ? got.value : fallbackResult(rawText)

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    // Details stay in the function log; callers get a stable code, never upstream or stack text.
    console.error('parse-capture:', errorKind(e))
    return new Response(JSON.stringify({ error: 'bad_request' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
