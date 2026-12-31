import { toFactKey } from './memory-facts'

const HEADING = /^(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/
const FENCE = /^\s*(`{3,}(?![^`]*`)|~{3,})/

/** One line, or a whole code block. */
export type MemoryBlock =
  | { kind: 'blank'; lines: string[] }
  | { kind: 'other'; key: string; lines: string[] }
  | FactBlock

export type FactBlock = {
  kind: 'fact'
  key: string
  lines: string[]
  /** The bullet it is indented under. */
  parent: FactBlock | null
}

export type MemorySection = {
  /** Level and words of the heading; empty for the text above the first one. */
  key: string
  level: number
  heading: string | null
  body: MemoryBlock[]
  children: MemorySection[]
}

const TAB = '    '
const BULLET = /^\s*[-*]\s/

const BLANK: MemoryBlock = { kind: 'blank', lines: [''] }

export const blankBlock = (): MemoryBlock => ({ ...BLANK })

function getLineIndent(line: string): number {
  const [space = ''] = /^\s*/.exec(line) ?? []
  return space.replaceAll('\t', TAB).length
}

export const getIndent = (block: MemoryBlock): number => getLineIndent(block.lines[0] ?? '')

/** The bullet a line with this indent belongs to, going up from the fact before it. */
function findParent(params: { previous: FactBlock | null; indent: number }): FactBlock | null {
  let above = params.previous
  while (above && (getIndent(above) >= params.indent || !BULLET.test(above.lines[0] ?? '')))
    above = above.parent
  return above
}

function toBlock(params: { line: string; previous: FactBlock | null }): MemoryBlock {
  const { line, previous } = params
  if (line.trim() === '') return { kind: 'blank', lines: [line] }
  const fact = toFactKey(line)
  if (fact === null) return { kind: 'other', key: line.trim(), lines: [line] }
  const parent = findParent({ previous, indent: getLineIndent(line) })
  return { kind: 'fact', key: fact, lines: [line], parent }
}

/** The code block opening at `start`. One left open to the end gets its closing line. */
function readCodeBlock(params: { lines: string[]; start: number; fence: string }): {
  block: MemoryBlock
  end: number
} {
  const { lines, start, fence } = params
  const isCloser = (line: string): boolean => {
    const mark = line.trim()
    return mark.length >= fence.length && FENCE.exec(line)?.[1] === mark && mark[0] === fence[0]
  }
  let end = start + 1
  while (end < lines.length && !isCloser(lines[end] ?? '')) end += 1
  if (end < lines.length) {
    const content = lines.slice(start, end)
    const block: MemoryBlock = {
      kind: 'other',
      key: content.join('\n').trimEnd(),
      lines: lines.slice(start, end + 1)
    }
    return { block, end: end + 1 }
  }
  while (end > start + 1 && lines[end - 1]?.trim() === '') end -= 1
  const content = lines.slice(start, end)
  return { block: { kind: 'other', key: content.join('\n').trimEnd(), lines: [...content, fence] }, end }
}

/** Sections by heading, each inside the one it belongs to. */
export function parseMemory(text: string): MemorySection {
  const root: MemorySection = { key: '', level: 0, heading: null, body: [], children: [] }
  const open = [root]
  const lines = text.split(/\r?\n/)
  let section = root
  let previous: FactBlock | null = null
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    const heading = HEADING.exec(line)
    const fence = FENCE.exec(line)?.[1]
    if (heading) {
      const level = heading[1]?.length ?? 1
      while (open.length > 1 && (open.at(-1)?.level ?? 0) >= level) open.pop()
      const words = (heading[2] ?? '').replace(/\s+/g, ' ').toLowerCase()
      section = { key: `${level} ${words}`, level, heading: line, body: [], children: [] }
      const parent = open.at(-1) ?? root
      parent.children.push(section)
      previous = null
      open.push(section)
      index += 1
    } else if (fence) {
      const { block, end } = readCodeBlock({ lines, start: index, fence })
      section.body.push(block)
      index = end
    } else {
      const block = toBlock({ line, previous })
      if (block.kind === 'fact') previous = block
      section.body.push(block)
      index += 1
    }
  }
  return root
}

export function printMemory(section: MemorySection): string[] {
  return [
    ...(section.heading === null ? [] : [section.heading]),
    ...section.body.flatMap((block) => block.lines),
    ...section.children.flatMap(printMemory)
  ]
}
