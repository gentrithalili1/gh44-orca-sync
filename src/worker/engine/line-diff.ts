import type { ChangeView } from '../../protocol'

/** Bigger comparisons would take too much time and memory. */
const MAX_TABLE_CELLS = 4_000_000

export type ChangedLine = ChangeView['lines'][number]

type Lines = { before: string[]; after: string[] }

/** The lines that differ, in order; in one place the removed ones come first. */
export function findChangedLines({ before, after }: Lines): ChangedLine[] {
  const shortest = Math.min(before.length, after.length)
  let start = 0
  while (start < shortest && before[start] === after[start]) start += 1
  let end = 0
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end += 1
  const middle = {
    before: before.slice(start, before.length - end),
    after: after.slice(start, after.length - end)
  }
  const isSmall = (middle.before.length + 1) * (middle.after.length + 1) <= MAX_TABLE_CELLS
  return isSmall ? compareLines(middle) : [...middle.before.map(toRemoved), ...middle.after.map(toAdded)]
}

/** Keeps the longest run of lines that both sides have in the same order. */
function compareLines({ before, after }: Lines): ChangedLine[] {
  const width = after.length + 1
  /** At `row * width + column`: how many lines the rest of both sides have in common. */
  const common = new Uint32Array((before.length + 1) * width)
  const getCommon = ({ row, column }: { row: number; column: number }): number =>
    common[row * width + column] ?? 0
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      common[row * width + column] =
        before[row] === after[column]
          ? getCommon({ row: row + 1, column: column + 1 }) + 1
          : Math.max(getCommon({ row: row + 1, column }), getCommon({ row, column: column + 1 }))
    }
  }

  const changed: ChangedLine[] = []
  let row = 0
  let column = 0
  while (row < before.length || column < after.length) {
    const removed = before[row]
    const added = after[column]
    if (removed !== undefined && removed === added) {
      row += 1
      column += 1
    } else if (
      removed !== undefined &&
      (added === undefined || getCommon({ row: row + 1, column }) >= getCommon({ row, column: column + 1 }))
    ) {
      changed.push(toRemoved(removed))
      row += 1
    } else if (added !== undefined) {
      changed.push(toAdded(added))
      column += 1
    }
  }
  return changed
}

function toRemoved(text: string): ChangedLine {
  return { kind: 'removed', text }
}

function toAdded(text: string): ChangedLine {
  return { kind: 'added', text }
}
