/** A slip is a block at a time. The time is read as an instant: the server and the app write the same one differently. */
export function slippedKey(block: { id: string; starts_at: string }): string {
  return `${block.id}@${Date.parse(block.starts_at)}`
}

/** A fresh slip brings back the offer for all current slips. A dismissal lasts its loop day (`dayStart`, ms), not
 * "while it's slipped": just after a reload the saved cache can be older than the dismissal and show no slip at all. */
export function slippedOffer(slipped: readonly string[], remembered: readonly string[], dayStart: number) {
  const kept = remembered.filter((key) => Number(key.slice(key.lastIndexOf('@') + 1)) >= dayStart)
  const hidden = new Set(kept)
  return {
    remembered: kept.length === remembered.length ? remembered : kept,
    show: slipped.some((key) => !hidden.has(key)),
  }
}
