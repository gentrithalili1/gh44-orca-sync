import { getIndent } from './memory-sections'
import type { FactBlock, MemoryBlock, MemorySection } from './memory-sections'

/** What a merge has put in so far. New lines are never compared with each other, only with this file. */
export type MergeState = { added: Set<MemoryBlock> }

const isBlank = (block: MemoryBlock | undefined): boolean => block?.kind === 'blank'

/** A fact with the bullets above it: the same words under two bullets are two facts. */
const placeOf = (fact: FactBlock): string => (fact.parent ? `${placeOf(fact.parent)}\n${fact.key}` : fact.key)

function withIndent(params: { fact: FactBlock; indent: number; parent: FactBlock | null }): FactBlock {
  const { fact, indent, parent } = params
  const isMoved = getIndent(fact) !== indent
  const lines = isMoved ? fact.lines.map((line) => `${' '.repeat(indent)}${line.trimStart()}`) : fact.lines
  return { ...fact, lines, parent }
}

/**
 * Adds the lines of `from` that `into` lacks: under their own bullet, else at the end of the first
 * section. `into` holds every section with this heading path, since a file can repeat a heading.
 */
export function addBlocks(params: { from: MemorySection; into: MemorySection[]; state: MergeState }): void {
  const { from, into, state } = params
  const places = new Map<string, FactBlock>()
  const others = new Set<string>()
  const childIndents = new Map<FactBlock, number>()
  for (const block of into.flatMap((section) => section.body)) {
    if (block.kind === 'fact' && block.parent) childIndents.set(block.parent, getIndent(block))
    if (block.kind === 'blank' || state.added.has(block)) continue
    if (block.kind === 'other') others.add(block.key)
    else if (!places.has(placeOf(block))) places.set(placeOf(block), block)
  }

  const atEnd: MemoryBlock[] = []
  const underBullet = new Map<FactBlock, MemoryBlock[]>()
  /** The fact in this file that a repo fact is, and the list its new sub-lines go to. */
  const matches = new Map<FactBlock, { fact: FactBlock; list: MemoryBlock[] }>()
  for (const block of from.body) {
    if (block.kind === 'blank') continue
    if (block.kind === 'other') {
      if (!others.has(block.key)) atEnd.push(block)
      continue
    }
    const known = places.get(placeOf(block))
    if (known) {
      const list = underBullet.get(known) ?? []
      underBullet.set(known, list)
      matches.set(block, { fact: known, list })
      continue
    }
    const above = block.parent && matches.get(block.parent)
    const parent = above?.fact ?? null
    // As deep as its new siblings, or it would belong to one of them.
    const indent =
      parent && block.parent
        ? (childIndents.get(parent) ?? getIndent(parent) + getIndent(block) - getIndent(block.parent))
        : 0
    const fact = withIndent({ fact: block, indent, parent })
    if (parent) childIndents.set(parent, indent)
    const list = above?.list ?? atEnd
    list.push(fact)
    matches.set(block, { fact, list })
  }

  const isUnchanged = atEnd.length === 0 && [...underBullet.values()].every((list) => list.length === 0)
  if (isUnchanged) return
  for (const list of [atEnd, ...underBullet.values()]) for (const block of list) state.added.add(block)
  for (const [index, section] of into.entries()) {
    section.body = insertBlocks({ body: section.body, underBullet, atEnd: index === 0 ? atEnd : [] })
  }
}

/** One pass over the body, since a file can have thousands of bullets with new lines. */
function insertBlocks(params: {
  body: MemoryBlock[]
  underBullet: Map<FactBlock, MemoryBlock[]>
  atEnd: MemoryBlock[]
}): MemoryBlock[] {
  const { body, underBullet, atEnd } = params
  const result: MemoryBlock[] = []
  const open: { indent: number; list: MemoryBlock[] }[] = []
  /** Lines that may follow the end of an open bullet. */
  let held: MemoryBlock[] = []
  const append = (blocks: MemoryBlock[]): void => blocks.forEach((block) => result.push(block))
  const closeTo = (indent: number): void => {
    while (open.length > 0 && (open.at(-1)?.indent ?? 0) >= indent) append(open.pop()?.list ?? [])
  }
  for (const block of body) {
    const indent = getIndent(block)
    if (isBlank(block) || (block.kind === 'other' && indent <= (open.at(-1)?.indent ?? -1))) {
      held.push(block)
      continue
    }
    if (block.kind === 'fact') closeTo(indent)
    append(held)
    held = []
    result.push(block)
    const list = block.kind === 'fact' ? underBullet.get(block) : undefined
    if (list && list.length > 0) open.push({ indent, list })
  }
  closeTo(0)
  let blankFrom = held.length
  while (blankFrom > 0 && isBlank(held[blankFrom - 1])) blankFrom -= 1
  append(held.slice(0, blankFrom))
  append(atEnd)
  append(held.slice(blankFrom))
  return result
}
