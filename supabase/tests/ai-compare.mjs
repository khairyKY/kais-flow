// Cloudflare and Groq side by side on made-up captures (English, Arabic, mixed) and three chat requests.
// Uses the app's real prompts and tools. Spends 13 requests at each. Takes about a minute and a half.
//
//   $env:USER_JWT (a signed-in user's token), $env:GROQ_API_KEY, then:
//   node supabase/tests/ai-compare.mjs
import { complete, jsonAnswer, providers } from '../functions/_shared/llm.ts'
import { buildSystemPrompt } from '../functions/parse-capture/prompt.ts'
import { CHAT_TOOLS } from '../functions/chat/plan.ts'

const env = (k) => process.env[k]
if (!env('USER_JWT') || !env('GROQ_API_KEY')) {
  console.error('Set both first; nothing was sent.')
  process.exit(1)
}
// Said on Wednesday 23 Dec 2026, 14:00 in Cairo (UTC+2).
const today = '2026-12-23T12:00:00Z'
const system = buildSystemPrompt({
  today,
  timezone: 'Africa/Cairo',
  domains: [{ id: 'd-uni', name: 'Academics' }, { id: 'd-life', name: 'Life' }],
  projects: [{ id: 'p-crypto', name: 'Cryptography', domain_id: 'd-uni' }],
})
// words → what a right answer carries
const CAPTURES = [
  ['finish crypto sheet friday 3pm one hour urgent', { due_at: '2026-12-25T13:00', duration_min: 60, priority: 1 }],
  ['gym tomorrow at 5pm for an hour and a half', { due_at: '2026-12-24T15:00', duration_min: 90 }],
  ['buy printer ink whenever', { due_at: null, priority: 3 }],
  ['call the dentist sunday 4pm remind me 10 min before', { due_at: '2026-12-27T14:00', reminder_offset_min: 10 }],
  ['كلم الدكتور بكرة الساعة ٤ العصر', { due_at: '2026-12-24T14:00' }],
  ['عايز اخلص شيت الكريبتو يوم الجمعة ضروري', { due_at: '2026-12-25', priority: 1 }],
  ['ذاكر ساعتين النهاردة الساعة ٨ بالليل', { due_at: '2026-12-23T18:00', duration_min: 120 }],
  ['اشتري حبر للطابعة لما افضى', { due_at: null }],
  ['meeting مع الفريق bukra 11 am نص ساعة', { due_at: '2026-12-24T09:00', duration_min: 30 }],
  ['ابعت ال report للـ TA النهاردة قبل ٦', { due_at: '2026-12-23T16:00' }],
]
const CHATS = ['Add gym tomorrow at 5pm for 90 minutes', 'ضيف مذاكرة كريبتو بكرة الساعة ٣ لمدة ساعة', 'Add three study blocks tomorrow: 10am, 1pm and 4pm, one hour each']
const wrong = (got, want) =>
  Object.entries(want).filter(([k, v]) => (typeof v === 'string' ? !String(got[k]).startsWith(v) : (got[k] ?? null) !== v)).map(([k, v]) => `${k}: ${got[k]} (want ${v})`)

async function lane(kind, p) {
  const tally = { right: 0, of: 0, ms: 0 }
  for (const [words, want] of kind === 'parse' ? CAPTURES : CHATS.map((w) => [w])) {
    const t0 = Date.now()
    const got = kind === 'parse'
      ? await complete([p], { messages: [{ role: 'system', content: system }, { role: 'user', content: words }], response_format: { type: 'json_object' }, temperature: 0.2 }, jsonAnswer)
      : await complete([p], { messages: [{ role: 'system', content: 'Today is Wednesday 2026-12-23 in Cairo. Plan every change with one propose call.' }, { role: 'user', content: words }], tools: CHAT_TOOLS, tool_choice: 'auto', temperature: 0.2, max_completion_tokens: 1024 }, (m) => m.tool_calls ?? [])
    tally.of++
    tally.ms += Date.now() - t0
    let bad
    if (!got.ok) bad = [`no answer (${got.status})`]
    else if (kind === 'parse') bad = wrong(got.value, want)
    else {
      const call = got.value[0]?.function
      const steps = call?.name === 'propose' ? JSON.parse(call.arguments).steps?.length ?? 0 : 0
      const need = words.includes('three') ? 3 : 1
      bad = steps === need ? [] : [`${steps} steps in propose (want ${need})`]
    }
    if (!bad.length) tally.right++
    console.log(`${bad.length ? '✗' : '✓'} ${p.name.padEnd(10)} ${words}${bad.length ? `\n    ${bad.join(' · ')}` : ''}`)
    // Groq's free plan: 10 requests and 8K tokens a minute, per model.
    if (p.name === 'groq') await new Promise((r) => setTimeout(r, 8_000))
  }
  return [`${kind} · ${p.name}`, { right: `${tally.right}/${tally.of}`, 'avg ms': Math.round(tally.ms / tally.of) }]
}
const lanes = ['parse', 'chat'].flatMap((kind) => providers(kind, env, env('USER_JWT')).map((p) => lane(kind, p)))
console.table(Object.fromEntries(await Promise.all(lanes)))
