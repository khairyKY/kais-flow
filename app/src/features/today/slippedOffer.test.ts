import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../../lib/queryClient'
import type { CalendarEvent, Task } from '../../lib/types'
import { cachedSlippedRows, selectedSlippedMoves, slippedCount, slippedKey, slippedOffer, slippedScheduleLine } from './slippedOffer'

vi.mock('../../lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: vi.fn() } } }))

afterEach(() => queryClient.clear())

const DAY = Date.parse('2026-12-27T02:00:00Z') // 04:00 in Cairo
const first = slippedKey({ id: 'block-a', starts_at: '2026-12-27T09:00:00Z' })
const second = slippedKey({ id: 'block-b', starts_at: '2026-12-27T10:00:00Z' })

describe('slipped offer', () => {
  it('stays hidden after the current blocks have been dismissed', () => {
    expect(slippedOffer([first, second], [first, second], DAY)).toEqual({ remembered: [first, second], show: false })
  })

  it('says when today’s search has closed and leaves room for a same-day destination after midnight', () => {
    const later = ['2026-12-28']
    const zone = 'Africa/Cairo'
    expect(slippedScheduleLine(later, new Date('2026-12-27T16:00:00Z'), zone, 30)).toBe('Today is full · draft proposes Tomorrow')
    expect(slippedScheduleLine(later, new Date('2026-12-27T17:40:00Z'), zone, 30)).toBe('Too late today · draft proposes Tomorrow')
    expect(slippedScheduleLine([...later, '2026-12-29'], new Date('2026-12-27T17:40:00Z'), zone, 30)).toBe('Too late today · see later times')
    expect(slippedScheduleLine(later, new Date('2026-12-27T23:00:00Z'), zone, 30)).toBeNull()
    expect(slippedScheduleLine([], new Date('2026-12-27T18:00:00Z'), zone, 30)).toBeNull()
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

  it('checks current bookings, task rows and focus entries when applying a visible draft', () => {
    const clock = new Date('2026-12-27T10:00:00Z')
    const zone = 'Africa/Cairo'
    const task = { id: 'task', title: 'Reading', status: 'todo' } as Task
    const block = {
      id: 'block', task_id: task.id, type: 'task', source: 'native', title: task.title,
      starts_at: '2026-12-27T07:00:00Z', ends_at: '2026-12-27T08:00:00Z',
      busy: true, all_day: false,
    } as CalendarEvent
    queryClient.setQueryData(['calendar_events'], [block])
    queryClient.setQueryData(['tasks'], [task])
    queryClient.setQueryData(['time_entries'], [])
    const read = () => cachedSlippedRows(clock, zone, null)!
    const [row] = read().rows
    const selected = [{ ...row, to: row.to! }]
    expect(selectedSlippedMoves(selected, read(), clock, zone)).toHaveLength(1)

    queryClient.setQueryData(['calendar_events'], [block, { ...block, ...row.to, id: 'meeting', task_id: null }])
    expect(selectedSlippedMoves(selected, read(), clock, zone)).toEqual([])
    queryClient.setQueryData(['calendar_events'], [block])
    queryClient.setQueryData(['tasks'], [{ ...task, paused: true }])
    expect(selectedSlippedMoves(selected, read(), clock, zone)).toEqual([])
    queryClient.setQueryData(['tasks'], [task])
    queryClient.setQueryData(['time_entries'], [{ task_id: task.id, started_at: block.starts_at, duration_min: 10 }])
    expect(selectedSlippedMoves(selected, read(), clock, zone)).toEqual([])
  })

  it('uses the same count copy when only some slips can fit', () => {
    const task = { id: 'task' } as Task
    const block = { id: 'block', starts_at: '2026-12-27T07:00:00Z', ends_at: '2026-12-27T08:00:00Z' } as CalendarEvent
    expect(slippedCount([{ task, block, to: block }, { task, block, to: null }])).toBe('2 blocks slipped · 1 can fit')
  })
})
