import type { ChangeDirection } from '../../protocol'
import type { LocalRead, SyncPart } from '../part'
import { hashValue, withEncoding, type Value } from '../repo'

/** Hashes of both sides at the last sync; they differ when the part calls two values the same. */
export type Base = { here: string; repo: string }

export type Comparison =
  /** `base` is what to remember: null forgets the item, undefined leaves it as it was. */
  | { status: 'same'; base?: Base | null }
  /** The item was deleted on one side and that stays so. */
  | { status: 'ignored' }
  | { status: 'conflict' }
  | {
      status: 'change'
      direction: ChangeDirection
      value: Value | null
      shouldWriteHere: boolean
      shouldWriteRepo: boolean
    }

export type CompareParams = {
  key: string
  here: Value | null
  repo: Value | null
  base: Base | null
  access: LocalRead['access']
  part: Pick<SyncPart, 'storage' | 'deletes' | 'isSame' | 'merge'>
}

const FILL_HERE = {
  status: 'change',
  direction: 'down',
  shouldWriteHere: true,
  shouldWriteRepo: false
} as const
const FILL_REPO = {
  status: 'change',
  direction: 'up',
  shouldWriteHere: false,
  shouldWriteRepo: true
} as const

export function compareItem({ key, here, repo, base, access, part }: CompareParams): Comparison {
  const isDownloadOnly = access === 'downloadOnly'
  if (here === null && repo === null)
    return isDownloadOnly ? { status: 'ignored' } : { status: 'same', base: null }
  const hereHash = here && hashValue({ value: here, storage: part.storage })
  const repoHash = repo && hashValue({ value: repo, storage: part.storage })
  const hasHereChanged = base === null || hereHash !== base.here
  const hasRepoChanged = base === null || repoHash !== base.repo

  if (here !== null && repo !== null && hereHash !== null && repoHash !== null) {
    const both = { here: here.content, repo: withEncoding({ value: repo, encoding: here.encoding }).content }
    if (hereHash === repoHash || part.isSame?.({ key, ...both })) {
      return { status: 'same', base: { here: hereHash, repo: repoHash } }
    }
    const merged = here.encoding === 'utf8' ? (part.merge?.({ key, ...both }) ?? null) : null
    if (merged !== null) {
      return compareMerged({
        value: { content: merged, encoding: 'utf8' },
        hereHash,
        repoHash,
        isDownloadOnly,
        part
      })
    }
  }

  if (isDownloadOnly)
    return repo !== null && hasRepoChanged ? { ...FILL_HERE, value: repo } : { status: 'ignored' }
  if (base === null) return repo === null ? { ...FILL_REPO, value: here } : { ...FILL_HERE, value: repo }
  if (here === null && part.deletes === 'none') return { ...FILL_HERE, value: repo }
  if (repo === null && part.deletes === 'none') return { ...FILL_REPO, value: here }
  if (repo === null && part.deletes === 'uploadOnly') {
    return hasHereChanged ? { ...FILL_REPO, value: here } : { status: 'ignored' }
  }
  if (hasHereChanged && hasRepoChanged) return { status: 'conflict' }
  if (hasRepoChanged) return { ...FILL_HERE, value: repo }
  if (hasHereChanged) return { ...FILL_REPO, value: here }
  return { status: 'ignored' }
}

function compareMerged({
  value,
  hereHash,
  repoHash,
  isDownloadOnly,
  part
}: {
  value: Value
  hereHash: string
  repoHash: string
  isDownloadOnly: boolean
  part: Pick<SyncPart, 'storage'>
}): Comparison {
  const hash = hashValue({ value, storage: part.storage })
  const shouldWriteHere = hash !== hereHash
  const shouldWriteRepo = hash !== repoHash && !isDownloadOnly
  if (!shouldWriteHere && !shouldWriteRepo) return { status: 'ignored' }
  return {
    status: 'change',
    direction: shouldWriteHere && shouldWriteRepo ? 'both' : shouldWriteHere ? 'down' : 'up',
    value,
    shouldWriteHere,
    shouldWriteRepo
  }
}
