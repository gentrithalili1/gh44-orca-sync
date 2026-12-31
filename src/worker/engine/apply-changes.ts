import { PART_IDS, type Skip } from '../../protocol'
import type { ApplyInput, ApplyOutcome, SyncContext, SyncPart } from '../part'
import { hashValue } from '../repo'
import { describeError } from '../safety'
import type { PlannedChange } from './change'
import type { Base } from './compare'
import type { DataFolder } from './data-folder'
import { createId, getItemPath } from './ids'
import type { SavedState } from './saved-state'
import { toSafeText } from './summaries'

export type Failure = { skip: Skip; item: PlannedChange }

export async function backUp({
  context,
  folder,
  downs
}: {
  context: SyncContext
  folder: DataFolder
  downs: PlannedChange[]
}): Promise<void> {
  if (downs.length === 0) return
  const paths = await Promise.all(
    groupByPart(downs).map(([part, items]) =>
      part.backupPaths({ context, keys: items.map(({ key }) => key) })
    )
  )
  await folder.backUp({ paths: paths.flat(), now: new Date() })
}

/** Writes to this computer, after the upload went through. */
export async function applyHere({
  context,
  saved,
  downs
}: {
  context: SyncContext
  saved: SavedState
  downs: PlannedChange[]
}): Promise<{ done: PlannedChange[]; failures: Failure[] }> {
  const done: PlannedChange[] = []
  const failures: Failure[] = []
  const waiting = await saved.readWaiting()
  for (const [part, items] of groupByPart(downs)) {
    const inputs = items.map(({ key, item, here }): ApplyInput => ({ key, item, expected: here }))
    const outcomes = await applyPart({ context, part, inputs })
    for (const item of items) {
      const own = outcomes.filter(({ key }) => key === item.key)
      const failed = own.find((outcome) => outcome.status === 'failed')
      const todos = own.flatMap((outcome) => (outcome.status === 'needsYou' ? [outcome.todo] : []))
      if (failed || own.length === 0) {
        const message = failed?.message ?? 'This could not be applied. Try again.'
        failures.push(createFailure({ item, message }))
      } else if (todos.length > 0) {
        waiting[getItemPath(item)] = { repoHash: getNewRepoHash(item) ?? '', todos }
      } else {
        delete waiting[getItemPath(item)]
        done.push(item)
      }
    }
  }
  await saved.writeWaiting(waiting)
  return { done, failures }
}

export async function rememberSynced({
  folder,
  repo,
  items
}: {
  folder: DataFolder
  repo: string
  items: PlannedChange[]
}): Promise<void> {
  if (items.length === 0) return
  const bases = await folder.readBases(repo)
  for (const planned of items) {
    const { part, key, item } = planned
    const partBases = bases.get(part.id) ?? new Map<string, Base>()
    bases.set(part.id, partBases)
    if (item === null) {
      partBases.delete(key)
      continue
    }
    const here = hashValue({ value: item, storage: part.storage })
    partBases.set(key, { here, repo: getNewRepoHash(planned) ?? here })
  }
  await folder.writeBases({ repo, bases })
}

/** What the repo holds for the item once the upload is done. */
function getNewRepoHash({ part, item, repoHash, shouldWriteRepo }: PlannedChange): string | null {
  if (!shouldWriteRepo) return repoHash
  return item && hashValue({ value: item, storage: part.storage })
}

async function applyPart({
  context,
  part,
  inputs
}: {
  context: SyncContext
  part: SyncPart
  inputs: ApplyInput[]
}): Promise<ApplyOutcome[]> {
  try {
    return await part.apply({ context, inputs })
  } catch (error) {
    context.log(`Applying ${part.id} failed: ${describeError(error)}`)
    return []
  }
}

function createFailure({ item, message }: { item: PlannedChange; message: string }): Failure {
  const { part, key, change } = item
  const id = createId(['failed', part.id, key])
  return {
    item,
    skip: { id, part: part.id, label: change.label, reason: 'failed', message: toSafeText(message) }
  }
}

function groupByPart(items: PlannedChange[]): [SyncPart, PlannedChange[]][] {
  return PART_IDS.flatMap((id): [SyncPart, PlannedChange[]][] => {
    const own = items.filter(({ part }) => part.id === id)
    return own[0] ? [[own[0].part, own]] : []
  })
}
