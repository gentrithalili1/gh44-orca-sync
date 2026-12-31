import type { Change, Skip } from '../../protocol'
import type { SyncItem, SyncPart } from '../part'
import type { Value } from '../repo'
import { assertNever } from './assert-never'
import type { Comparison } from './compare'
import type { Entry } from './entries'
import { createId } from './ids'
import { HIDDEN_TEXT, isSecretValue, summarizeSide, toSafeText } from './summaries'

export type PlannedChange = {
  change: Change
  key: string
  part: SyncPart
  /** What both sides should hold; null removes the item. */
  item: SyncItem | null
  here: Value | null
  repo: Value | null
  repoHash: string | null
  shouldWriteHere: boolean
  shouldWriteRepo: boolean
}

type ChangeComparison = Extract<Comparison, { status: 'change' }>

export function createChange({
  entry,
  comparison,
  part
}: {
  entry: Entry
  comparison: ChangeComparison
  part: SyncPart
}): PlannedChange {
  const { key, label, group, here, repo, hereHash, repoHash } = entry
  const { direction, value, shouldWriteHere, shouldWriteRepo } = comparison
  return {
    change: {
      id: createId([part.id, key, direction, hereHash, repoHash]),
      itemId: createId(['item', part.id, key]),
      part: part.id,
      direction,
      label: toSafeText(label),
      detail: describeDirection({ entry, comparison, part })
    },
    key,
    part,
    item: value && { key, label, ...(group === undefined ? {} : { group }), ...pickValue(value) },
    here: here && pickValue(here),
    repo: repo && pickValue(repo),
    repoHash,
    shouldWriteHere,
    shouldWriteRepo
  }
}

function describeDirection({
  entry: { key, here, repo },
  comparison: { direction, value },
  part
}: {
  entry: Entry
  comparison: ChangeComparison
  part: SyncPart
}): string {
  const describe = (side: { direction: 'down' | 'up'; before: Value | null }): string =>
    isSecretValue(side.before) || isSecretValue(value)
      ? HIDDEN_TEXT
      : toSafeText(
          part.describeChange({
            key,
            direction: side.direction,
            before: side.before?.content ?? null,
            after: value?.content ?? null
          })
        )
  switch (direction) {
    case 'down':
      return describe({ direction, before: here })
    case 'up':
      return describe({ direction, before: repo })
    case 'both':
      return `here ${describe({ direction: 'down', before: here })} · repo ${describe({ direction: 'up', before: repo })}`
    default:
      return assertNever(direction)
  }
}

function pickValue({ content, encoding }: Value): Value {
  return { content, encoding }
}

export function createConflict({ entry, part }: { entry: Entry; part: SyncPart }): Skip {
  const { key, label, here, repo, hereHash, repoHash } = entry
  return {
    id: createId(['conflict', part.id, key, hereHash, repoHash]),
    part: part.id,
    label: toSafeText(label),
    reason: 'conflict',
    here: summarizeSide({ value: here, other: repo, storage: part.storage }),
    repo: summarizeSide({ value: repo, other: here, storage: part.storage })
  }
}
