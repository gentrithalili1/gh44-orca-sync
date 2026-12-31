import { PART_LABELS, type PartState } from '../../protocol'
import type { LocalRead, SyncContext, SyncItem, SyncPart } from '../part'
import type { RepoPart } from '../repo'
import { describeError, isSafeRepoPath } from '../safety'
import { createChange, createConflict, type PlannedChange } from './change'
import { compareItem, type Base } from './compare'
import { collectEntries, collectGroups, type Entry } from './entries'
import { createPartReport, type PartReport } from './part-report'
import type { Selection, Waiting } from './saved-state'
import { findSecretSkip } from './secret-skip'
import { toSafeText } from './summaries'

export type PartPlan = Pick<PartReport, 'skips' | 'todos' | 'sources'> & {
  state: PartState
  changes: PlannedChange[]
  bases: Map<string, Base>
  waiting: Map<string, Waiting[string]>
}

/** `bases` is changed to what is now known to be equal. */
export async function planPart({
  context,
  part,
  repoPart,
  bases,
  waiting: allWaiting,
  selection
}: {
  context: SyncContext
  part: SyncPart
  repoPart: RepoPart
  bases: Map<string, Base>
  waiting: Waiting
  selection: Selection
}): Promise<PartPlan> {
  const isOn = selection.parts[part.id] ?? part.isOnByDefault
  const local = await readLocal({ context, part })
  const prefix = `${part.id}/`
  const waiting = new Map(Object.entries(allWaiting).filter(([id]) => id.startsWith(prefix)))
  const { groups, groupOf } = collectGroups({ part, local, repoPart, isOn, offGroups: selection.offGroups })
  const report = createPartReport(part)
  const { skips, todos, sources } = report
  const plan: PartPlan = {
    state: { id: part.id, isOn, count: local.items.length, groups },
    changes: [],
    bases,
    waiting,
    skips,
    todos,
    sources
  }
  if (!isOn) return plan
  const isOff = (group: string | undefined): boolean =>
    group !== undefined && selection.offGroups.includes(`${prefix}${group}`)

  const problem = local.problem ?? getRepoProblem({ part, repoPart })
  if (problem !== null) {
    report.addFailure({ key: '', label: PART_LABELS[part.id], message: toSafeText(problem) })
    for (const [id, kept] of waiting) {
      const key = id.slice(prefix.length)
      if (!isOff(groupOf(key))) kept.todos.forEach((todo) => report.addTodo({ todo, key }))
    }
    return plan
  }

  for (const path of repoPart.refused.filter((refused) => !isOff(groupOf(refused)))) {
    report.addFailure({
      key: path,
      label: path || part.id,
      message: 'This entry in the repo is a link, too large or has an unsafe name, so it was left out.'
    })
  }

  const downs: PlannedChange[] = []
  for (const entry of collectEntries({ part, local, repoPart, bases })) {
    if (isOff(entry.group)) continue
    const change = await planEntry({ context, part, access: local.access, entry, bases, waiting, report })
    if (change) (change.shouldWriteHere ? downs : plan.changes).push(change)
  }

  const blocked = await findBlocked({ context, part, items: downs.flatMap(({ item }) => item ?? []) })
  for (const change of downs) {
    const todo = blocked.get(change.key)
    if (todo) report.addTodo({ todo, key: change.key })
    else plan.changes.push(change)
  }
  return plan
}

/** The change to offer for one item, or null; everything else about it goes into the report. */
async function planEntry({
  context,
  part,
  access,
  entry,
  bases,
  waiting,
  report
}: {
  context: SyncContext
  part: SyncPart
  access: LocalRead['access']
  entry: Entry
  bases: Map<string, Base>
  waiting: PartPlan['waiting']
  report: PartReport
}): Promise<PlannedChange | null> {
  const { key, label } = entry
  const unusable = getEntryProblem({ entry, part })
  if (unusable !== null) {
    report.addFailure({ key, label, message: unusable })
    return null
  }
  const waitingId = `${part.id}/${key}`
  const kept = waiting.get(waitingId)
  const comparison = compareItem({ ...entry, access, part })
  if (comparison.status === 'same') {
    waiting.delete(waitingId)
    if (comparison.base) bases.set(key, comparison.base)
    if (comparison.base === null) bases.delete(key)
    return null
  }
  // With only an upload left, this computer already has what the to-do asked for.
  const isDoneHere = comparison.status === 'change' && !comparison.shouldWriteHere
  if (!isDoneHere) kept?.todos.forEach((todo) => report.addTodo({ todo, key }))
  if (comparison.status === 'ignored') return null
  if (comparison.status === 'conflict') {
    report.addSkip({ key, skip: createConflict({ entry, part }) })
    return null
  }
  // Its to-do is still open for this very value, so it is not offered a second time.
  if (kept?.repoHash === entry.repoHash && comparison.shouldWriteHere) return null
  const change = createChange({ entry, comparison, part })
  const skip =
    change.shouldWriteRepo && change.item ? await findSecretSkip({ context, part, item: change.item }) : null
  if (skip) report.addSkip({ key, skip })
  return skip ? null : change
}

function getEntryProblem({ entry, part }: { entry: Entry; part: SyncPart }): string | null {
  if (part.storage === 'files' && !isSafeRepoPath(entry.key))
    return 'This file name does not work on every computer, so it was left out.'
  return entry.isUnusable ? 'The copy in the repo can not be used by this version, so it was left out.' : null
}

async function readLocal({ context, part }: { context: SyncContext; part: SyncPart }): Promise<LocalRead> {
  try {
    return await part.readLocal(context)
  } catch (error) {
    context.log(`Reading ${part.id} failed: ${describeError(error)}`)
    return {
      items: [],
      groups: [],
      access: 'downloadOnly',
      problem: 'This could not be read on this computer. Check again.'
    }
  }
}

function getRepoProblem({ part, repoPart }: { part: SyncPart; repoPart: RepoPart }): string | null {
  return repoPart.isBroken
    ? `${part.id}.json in the repo can't be read. Fix or delete it on GitHub, then check again.`
    : null
}

async function findBlocked({
  context,
  part,
  items
}: {
  context: SyncContext
  part: SyncPart
  items: SyncItem[]
}): ReturnType<NonNullable<SyncPart['findBlocked']>> {
  if (!part.findBlocked || items.length === 0) return new Map()
  try {
    return await part.findBlocked({ context, items })
  } catch (error) {
    // Applying them reports what is wrong per item.
    context.log(`Checking ${part.id} failed: ${describeError(error)}`)
    return new Map()
  }
}
