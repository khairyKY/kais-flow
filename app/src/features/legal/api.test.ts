import { beforeEach, describe, expect, it, vi } from 'vitest'

const { readGoogle, invoke, disconnectGoogle, signOut, writeRow } = vi.hoisted(() => ({
  readGoogle: vi.fn(), invoke: vi.fn(), disconnectGoogle: vi.fn(), signOut: vi.fn(), writeRow: vi.fn(),
}))
vi.mock('../../lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: readGoogle }) }), functions: { invoke } },
}))
vi.mock('../../lib/outbox', () => ({ writeRow }))
vi.mock('../auth/AuthProvider', () => ({ signOut, useAuth: vi.fn() }))
vi.mock('../settings/api', () => ({ disconnectGoogle }))

const { queryClient } = await import('../../lib/queryClient')
const { agreeToCurrent, deleteAccount, dismissNote } = await import('./api')
const { CURRENT, LEGAL_NOTES, noticeDoc } = await import('../../../../supabase/functions/_shared/legal.ts')

beforeEach(() => {
  writeRow.mockClear()
  queryClient.clear()
})

describe('agreeToCurrent', () => {
  it('writes one row per document still owed, at the current version', () => {
    queryClient.setQueryData(['consents'], [])
    agreeToCurrent(['terms', 'privacy'])
    expect(writeRow.mock.calls.map(([, r]) => [r.document, r.version])).toEqual([['terms', CURRENT.terms], ['privacy', CURRENT.privacy]])
  })

  it('writes nothing for what another device already agreed to (a second tap, an open card)', () => {
    queryClient.setQueryData(['consents'], [{ id: 'a', document: 'terms', version: CURRENT.terms, accepted_at: '' }])
    agreeToCurrent(['terms', 'privacy'])
    expect(writeRow.mock.calls.map(([, r]) => r.document)).toEqual(['privacy'])
    writeRow.mockClear()
    queryClient.setQueryData(['consents'], [{ id: 'a', document: 'terms', version: CURRENT.terms, accepted_at: '' }, { id: 'b', document: 'privacy', version: CURRENT.privacy, accepted_at: '' }])
    agreeToCurrent(['terms', 'privacy'])
    expect(writeRow).not.toHaveBeenCalled()
  })
})

describe('dismissNote', () => {
  it('is one consents row named for the note', () => {
    dismissNote(LEGAL_NOTES[0])
    expect(writeRow).toHaveBeenCalledTimes(1)
    expect(writeRow.mock.calls[0][0]).toBe('consents')
    expect(writeRow.mock.calls[0][1]).toMatchObject({ document: noticeDoc(LEGAL_NOTES[0]), version: LEGAL_NOTES[0].id })
  })
})

describe('deleteAccount', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    readGoogle.mockResolvedValue({ data: [{ provider: 'google' }], error: null })
    disconnectGoogle.mockResolvedValue({ ok: true, revoked: true, mirrorCleared: true })
    invoke.mockResolvedValue({ error: null })
  })

  it('disconnects Google before deleting and signs out after deletion', async () => {
    expect(await deleteAccount()).toBe('deleted')
    expect(disconnectGoogle).toHaveBeenCalledWith(true)
    expect(invoke).toHaveBeenCalledWith('delete-account', { body: { confirm: 'DELETE' } })
    expect(signOut).toHaveBeenCalledWith({ discardUnsynced: true })
    expect(disconnectGoogle.mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder[0])
    expect(invoke.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0])
  })

  it('deletes directly when the integrations read confirms there is no Google connection', async () => {
    readGoogle.mockResolvedValue({ data: [], error: null })
    expect(await deleteAccount()).toBe('deleted')
    expect(disconnectGoogle).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('waits if disconnect fails and lets the next attempt try again', async () => {
    disconnectGoogle.mockRejectedValueOnce(new Error('Google unavailable'))
    expect(await deleteAccount()).toBe('google-incomplete')
    expect(invoke).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(await deleteAccount()).toBe('deleted')
    expect(disconnectGoogle).toHaveBeenCalledTimes(2)
  })

  it.each([
    { ok: true, revoked: false, mirrorCleared: true },
    { ok: true, revoked: true, mirrorCleared: false },
    { ok: true },
  ])('waits if cleanup is incomplete or unknown (%j)', async (result) => {
    disconnectGoogle.mockResolvedValue(result)
    expect(await deleteAccount()).toBe('google-incomplete')
    expect(invoke).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
  })

  it('waits if the integrations read fails', async () => {
    readGoogle.mockResolvedValue({ data: null, error: new Error('read failed') })
    expect(await deleteAccount()).toBe('google-incomplete')
    expect(disconnectGoogle).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('deletes on an explicit override without depending on Google or the integrations read', async () => {
    expect(await deleteAccount({ skipGoogle: true })).toBe('deleted')
    expect(readGoogle).not.toHaveBeenCalled()
    expect(disconnectGoogle).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledOnce()
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('leaves the session in place if account deletion fails', async () => {
    const error = new Error('deletion failed')
    invoke.mockResolvedValue({ error })
    await expect(deleteAccount()).rejects.toThrow(error)
    expect(signOut).not.toHaveBeenCalled()
  })
})
