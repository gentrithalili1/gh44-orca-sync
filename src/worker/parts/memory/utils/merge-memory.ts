import { addBlocks } from './add-blocks'
import type { MergeState } from './add-blocks'
import { blankBlock, parseMemory, printMemory } from './memory-sections'
import type { MemoryBlock, MemorySection } from './memory-sections'

const TITLE_LEVEL = 1

const isBlank = (block: MemoryBlock | undefined): boolean => block?.kind === 'blank'

/** A top heading before any other. */
function findTitle(root: MemorySection): MemorySection | undefined {
  const [first] = root.children
  return first?.level === TITLE_LEVEL ? first : undefined
}

const findChild = (params: { parent: MemorySection; key: string }): MemorySection | undefined =>
  params.parent.children.find(({ key }) => key === params.key)

/** Puts everything above the first top heading under `title`, as if the file had started with it. */
function addTitle(params: { root: MemorySection; title: MemorySection }): void {
  const { root, title } = params
  const next = root.children.findIndex(({ level }) => level === TITLE_LEVEL)
  const end = next === -1 ? root.children.length : next
  const own = { ...title, body: root.body, children: root.children.slice(0, end) }
  root.body = []
  root.children = [own, ...root.children.slice(end)]
}

/** Two titles count as one, and a file without one gets the other's. */
function alignTitles(params: { target: MemorySection; from: MemorySection }): { hasNewTitle: boolean } {
  const { target, from } = params
  const title = findTitle(target)
  const repoTitle = findTitle(from)
  if (title && repoTitle) {
    const other =
      findChild({ parent: target, key: repoTitle.key }) ?? findChild({ parent: from, key: title.key })
    const own = other ? [] : from.children.filter(({ key }) => key === repoTitle.key)
    for (const section of own) section.key = title.key
  }
  if (title && !repoTitle && !findChild({ parent: from, key: title.key })) addTitle({ root: from, title })
  const hasNewTitle = !title && repoTitle !== undefined && !findChild({ parent: target, key: repoTitle.key })
  if (hasNewTitle) addTitle({ root: target, title: repoTitle })
  return { hasNewTitle }
}

/** The last body in the file order of `section`. */
function findLastBody(section: MemorySection): MemoryBlock[] {
  const last = section.children.at(-1)
  return last ? findLastBody(last) : section.body
}

function addSection(params: {
  parent: MemorySection
  from: MemorySection
  state: MergeState
}): MemorySection {
  const { parent, from, state } = params
  // After a section of a higher level it would belong to that one, so it goes above it.
  let at = parent.children.length
  while (at > 0 && (parent.children[at - 1]?.level ?? 0) < from.level) at -= 1
  const previous = parent.children[at - 1]
  const before = previous ? findLastBody(previous) : parent.body
  if (before.length > 0 && !isBlank(before.at(-1))) before.push(blankBlock())
  const body = [...from.body]
  while (isBlank(body.at(-1))) body.pop()
  if (body.length > 0) body.push(blankBlock())
  for (const block of body) state.added.add(block)
  const section: MemorySection = { ...from, body, children: [] }
  parent.children.splice(at, 0, section)
  return section
}

/** Returns whether a heading was added. `targets` are the sections with the heading path of `from`. */
function mergeChildren(params: {
  targets: [MemorySection, ...MemorySection[]]
  from: MemorySection
  state: MergeState
}): boolean {
  const { targets, from, state } = params
  let hasNewHeading = false
  for (const child of from.children) {
    const [match, ...others] = targets
      .flatMap((section) => section.children)
      .filter(({ key }) => key === child.key)
    if (match) addBlocks({ from: child, into: [match, ...others], state })
    const next = match ?? addSection({ parent: targets[0], from: child, state })
    const hasNewInside = mergeChildren({ targets: [next, ...others], from: child, state })
    hasNewHeading ||= hasNewInside || !match
  }
  return hasNewHeading
}

/**
 * Every line of both: this computer's order first, new lines of the repo at the end of their heading.
 * A line is only the same when its headings and the bullets above it are the same too.
 */
export function mergeMemory(params: { here: string; repo: string }): string {
  const { here, repo } = params
  if (here.trim() === '') return repo.trim() === '' ? here : repo
  const target = parseMemory(here)
  const from = parseMemory(repo)
  const state: MergeState = { added: new Set() }
  const { hasNewTitle } = alignTitles({ target, from })
  addBlocks({ from, into: [target], state })
  const hasNewHeading = mergeChildren({ targets: [target], from, state })
  if (state.added.size === 0 && !hasNewHeading && !hasNewTitle) return here
  const lines = printMemory(target)
  while (lines.at(-1)?.trim() === '') lines.pop()
  if (/\n\s*$/.test(here)) lines.push('')
  return lines.join(here.includes('\r\n') ? '\r\n' : '\n')
}

/** True when neither text has a line the other lacks, whatever the order. */
export function hasSameMemory(params: { here: string; repo: string }): boolean {
  const { here, repo } = params
  return mergeMemory({ here, repo }) === here && mergeMemory({ here: repo, repo: here }) === repo
}
