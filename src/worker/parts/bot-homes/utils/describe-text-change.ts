/** Above this many line pairs, the changed block counts as rewritten. */
const MAX_COMPARED_PAIRS = 4_000_000

const toLines = (text: string): string[] => {
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** "new", or the lines added and removed: "+4 −1". */
export function describeTextChange(params: { before: string | null; after: string | null }): string {
  if (params.before === null) return 'new'
  if (params.after === null) return 'removed'
  let before = toLines(params.before)
  let after = toLines(params.after)
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  before = before.slice(start)
  after = after.slice(start)
  let end = 0
  while (end < before.length && end < after.length && before.at(-1 - end) === after.at(-1 - end)) end += 1
  before = before.slice(0, before.length - end)
  after = after.slice(0, after.length - end)
  const kept = countSharedLines({ before, after })
  const added = after.length - kept
  const removed = before.length - kept
  const parts = [added > 0 ? `+${added}` : '', removed > 0 ? `−${removed}` : '']
  return parts.filter(Boolean).join(' ') || 'line endings'
}

/** The longest run of lines both have in the same order. */
function countSharedLines(params: { before: string[]; after: string[] }): number {
  const { before, after } = params
  if (before.length * after.length > MAX_COMPARED_PAIRS) return 0
  let previous = Array.from({ length: after.length + 1 }, () => 0)
  for (const line of before) {
    const current = [0]
    for (const [index, other] of after.entries()) {
      const shared =
        line === other ? (previous[index] ?? 0) + 1 : Math.max(previous[index + 1] ?? 0, current[index] ?? 0)
      current.push(shared)
    }
    previous = current
  }
  return previous.at(-1) ?? 0
}
