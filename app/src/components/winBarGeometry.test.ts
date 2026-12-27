import { expect, it } from 'vitest'
import { captionButtonRect } from './winBarGeometry'

it('rounds physical edges of bounds that already include CSS zoom', () => {
  expect(captionButtonRect({ left: 150.25, top: 0, right: 202.75, bottom: 47.5 }, 1.5)).toEqual([225, 0, 79, 71])
  expect(captionButtonRect({ left: 8, top: 0, right: 8, bottom: 20 }, 2)).toBeNull()
})
