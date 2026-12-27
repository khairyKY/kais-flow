/** DOM bounds already include the app's root CSS zoom. Convert each edge to
 * device pixels so the overlay fits at fractional DPI without a one-pixel gap. */
export function captionButtonRect(
  rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>,
  dpr: number,
): [x: number, y: number, w: number, h: number] | null {
  const x = Math.round(rect.left * dpr)
  const y = Math.round(rect.top * dpr)
  const w = Math.round(rect.right * dpr) - x
  const h = Math.round(rect.bottom * dpr) - y
  return w > 0 && h > 0 ? [x, y, w, h] : null
}

/** Top of the usable viewport for overlays positioned in layout pixels. */
export function captionInset(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--winbar-h')) || 0
}
