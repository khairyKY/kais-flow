import { describe, expect, it } from 'vitest'
import { errorKind, aiFailure } from '../../../../supabase/functions/_shared/groqLog.ts'

// Legal review C7: a failed AI call logs its status and the provider's error code, never the body.
describe('groqLog', () => {
  it('keeps the status and the code, drops the message and any echoed generation', async () => {
    const body = { error: { message: 'my journal: I felt awful today', type: 'invalid_request_error', code: 'json_validate_failed', failed_generation: 'I felt awful today' } }
    const line = await aiFailure(new Response(JSON.stringify(body), { status: 400 }))
    expect(line).toBe('400 json_validate_failed')
  })

  it('falls back to the type, and never logs a code that looks like content', async () => {
    expect(await aiFailure(new Response(JSON.stringify({ error: { type: 'rate_limit_exceeded' } }), { status: 429 }))).toBe('429 rate_limit_exceeded')
    expect(await aiFailure(new Response(JSON.stringify({ error: { code: 'Call Sara about the biopsy' } }), { status: 400 }))).toBe('400 unknown')
    expect(await aiFailure(new Response(JSON.stringify({ success: false, errors: [{ code: 3036, message: 'my journal' }] }), { status: 429 }))).toBe('429 3036')
    expect(await aiFailure(new Response('<html>bad gateway</html>', { status: 502 }))).toBe('502 unreadable')
  })

  it('an error is its class and database code, never its message', () => {
    let parseError: unknown
    try {
      JSON.parse('my private note')
    } catch (e) {
      parseError = e
    }
    expect(errorKind(parseError)).toBe('SyntaxError')
    expect(errorKind({ code: '23503', message: 'Key (id)=(secret) is not present' })).toBe('object 23503')
  })
})
