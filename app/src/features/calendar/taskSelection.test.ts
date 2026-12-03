import { describe, expect, it } from 'vitest'
import { selectTaskRange } from './taskSelection'

describe('calendar task selection', () => {
  const order = ['a', 'b', 'c', 'd']
  it('toggles a single task without mutating the prior selection', () => {
    const before = new Set(['a'])
    expect([...selectTaskRange(before, order, 'b', null, false)]).toEqual(['a', 'b'])
    expect([...selectTaskRange(before, order, 'a', null, false)]).toEqual([])
    expect([...before]).toEqual(['a'])
  })
  it('includes both ends of a forward or backward Shift range', () => {
    expect([...selectTaskRange(new Set(), order, 'd', 'b', true)]).toEqual(['b', 'c', 'd'])
    expect([...selectTaskRange(new Set(), order, 'b', 'd', true)]).toEqual(['b', 'c', 'd'])
  })
  it('uses visible order, retaining prior picks and omitting filtered-out tasks', () => {
    expect([...selectTaskRange(new Set(['d']), ['c', 'a'], 'a', 'c', true)]).toEqual(['d', 'c', 'a'])
  })
  it('an anchor removed by filtering falls back to toggling the clicked task', () => {
    expect([...selectTaskRange(new Set(['a']), ['b', 'c'], 'c', 'a', true)]).toEqual(['a', 'c'])
  })
})
