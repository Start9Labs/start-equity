// Taiga's native select uses the label as the DOM option value.
export function hasDistinctOptionLabels<T>(
  items: readonly T[],
  stringify: (item: T) => string,
): boolean {
  const labels = new Set<string>()
  for (const item of items) {
    const label = stringify(item)
    if (!label || labels.has(label)) return false
    labels.add(label)
  }
  return true
}
