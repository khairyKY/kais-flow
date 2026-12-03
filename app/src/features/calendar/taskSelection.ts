/** Shift selects an inclusive range in displayed order; modifier clicks toggle one task. */
export function selectTaskRange(current: ReadonlySet<string>, order: readonly string[], id: string, anchor: string | null, range: boolean): ReadonlySet<string> {
  const next = new Set(current)
  const a = anchor ? order.indexOf(anchor) : -1
  const b = order.indexOf(id)
  if (range && a >= 0 && b >= 0) {
    for (const key of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(key)
  } else if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
