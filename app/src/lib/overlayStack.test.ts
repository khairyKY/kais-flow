import { afterEach, describe, expect, it, vi } from 'vitest'
import { Capacitor } from '@capacitor/core'
import { closeTopOverlay, pushOverlay } from './overlayStack'
import { installAndroidBack, pageBack } from './androidBack'

describe('overlay stack (Escape + Android Back)', () => {
  it('closes overlays newest first, one per press', () => {
    const closed: string[] = []
    const off: Record<string, () => void> = {}
    for (const name of ['sheet', 'picker', 'menu']) {
      off[name] = pushOverlay(() => {
        closed.push(name)
        off[name]() // what the overlay's unmount does
      })
    }
    expect(closeTopOverlay()).toBe(true)
    expect(closeTopOverlay()).toBe(true)
    expect(closeTopOverlay()).toBe(true)
    expect(closed).toEqual(['menu', 'picker', 'sheet'])
    expect(closeTopOverlay()).toBe(false)
  })

  it('keeps the order when an overlay underneath closes on its own', () => {
    const closed: string[] = []
    const offSelection = pushOverlay(() => closed.push('selection'))
    const offSearch = pushOverlay(() => closed.push('search'))
    offSelection() // selection mode ended by tapping ✕, not by Back
    expect(closeTopOverlay()).toBe(true)
    offSearch()
    expect(closeTopOverlay()).toBe(false)
    expect(closed).toEqual(['search'])
  })

  it('leaves an overlay that refuses to close on top', () => {
    const closed: string[] = []
    const offBusy = pushOverlay(() => closed.push('busy'))
    closeTopOverlay()
    closeTopOverlay()
    expect(closed).toEqual(['busy', 'busy'])
    offBusy()
  })
})

describe('Android Back with no overlay open', () => {
  it('walks the app history first', () => {
    expect(pageBack('/today', 2)).toBe('history')
    expect(pageBack('/inbox', 1)).toBe('history')
  })
  it('goes to Today from any other first page', () => {
    expect(pageBack('/inbox', 0)).toBe('today')
    expect(pageBack('/projects/42', 0)).toBe('today')
  })
  it('leaves the app from Today, or from pages outside the signed-in shell', () => {
    expect(pageBack('/today', 0)).toBe('leave')
    expect(pageBack('/sign-in', 0)).toBe('leave')
  })
})

describe('the iPhone’s swipe back', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('closes the top overlay, then a page; on a tab with nothing behind it does nothing', () => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    const back = vi.fn()
    const today = vi.fn()
    const w = { location: { pathname: '/projects/42' }, history: { state: { idx: 1 } as { idx: number } | null, back } } as unknown as { __kfBack: () => void; location: { pathname: string }; history: { state: unknown } }
    vi.stubGlobal('window', w)
    installAndroidBack(today)
    const off = pushOverlay(() => off())
    w.__kfBack()
    expect(back).not.toHaveBeenCalled()
    w.__kfBack()
    expect(back).toHaveBeenCalledTimes(1)
    w.history.state = null // opened straight here (a notification)
    w.__kfBack()
    expect(today).toHaveBeenCalledTimes(1)
    for (const tab of ['/today', '/inbox', '/calendar', '/sign-in']) {
      w.location.pathname = tab
      w.__kfBack()
    }
    expect(back).toHaveBeenCalledTimes(1)
    w.location.pathname = '/calendar' // a day opened from Today's strip
    w.history.state = { idx: 1 }
    w.__kfBack()
    expect(back).toHaveBeenCalledTimes(2)
    expect(today).toHaveBeenCalledTimes(1)
  })
})
