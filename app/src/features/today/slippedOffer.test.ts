import { describe, expect, it } from 'vitest'
import { slippedKey, slippedOffer } from './slippedOffer'

const DAY = Date.parse('2026-12-27T02:00:00Z') // 04:00 in Cairo
const first = slippedKey({ id: 'block-a', starts_at: '2026-12-27T09:00:00Z' })
const second = slippedKey({ id: 'block-b', starts_at: '2026-12-27T10:00:00Z' })

describe('slipped offer', () => {
  it('stays hidden after the current blocks have been dismissed', () => {
    expect(slippedOffer([first, second], [first, second], DAY)).toEqual({ remembered: [first, second], show: false })
  })

  it('shows when there is a new slip, even if the same block was dismissed at its old time', () => {
    const moved = slippedKey({ id: 'block-a', starts_at: '2026-12-27T11:00:00Z' })
    expect(slippedOffer([moved, second], [first, second], DAY).show).toBe(true)
  })

  it('keeps a dismissal while an older saved copy shows no slip (a reload)', () => {
    const stale = slippedOffer([], [first, second], DAY)
    expect(slippedOffer([first, second], stale.remembered, DAY).show).toBe(false)
  })

  it('reads one instant the same however it is written', () => {
    expect(slippedKey({ id: 'block-a', starts_at: '2026-12-27T09:00:00+00:00' })).toBe(first)
  })

  it('forgets dismissals once their loop day is over, and unreadable ones', () => {
    expect(slippedOffer([], [first, 'junk'], DAY + 86_400_000)).toEqual({ remembered: [], show: false })
  })
})
