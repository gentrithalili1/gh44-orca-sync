import type { PartGroup } from '../../protocol'
import type { LocalGroup, LocalRead, SyncPart } from '../part'
import { hashValue, type RepoPart, type Value } from '../repo'
import type { Base } from './compare'
import { getGroupId } from './saved-state'
import { toSafeText } from './summaries'

/** One item with what both sides hold and held. */
export type Entry = {
  key: string
  label: string
  group: string | undefined
  /** This version can't use the repo's copy, while this computer has one too. */
  isUnusable: boolean
  here: Value | null
  repo: Value | null
  hereHash: string | null
  repoHash: string | null
  base: Base | null
}

type Sides = { part: SyncPart; local: LocalRead; repoPart: RepoPart }

export function collectGroups({
  part,
  local,
  repoPart,
  isOn,
  offGroups
}: Sides & { isOn: boolean; offGroups: string[] }): {
  groups: PartGroup[]
  groupOf: (key: string) => string | undefined
} {
  const groups = new Map<string, LocalGroup>(local.groups.map((group) => [group.id, group]))
  const byKey = new Map(local.items.map(({ key, group }) => [key, group]))
  if (isOn) {
    for (const [key, { content }] of repoPart.values) {
      if (byKey.has(key) || !isKnown({ part, key, content })) continue
      const { group } = part.describeRepoItem({ key, content })
      byKey.set(key, group?.id)
      if (group && !groups.has(group.id)) groups.set(group.id, group)
    }
  }
  return {
    groups: [...groups.values()].map(({ id, label, note, warning }) => ({
      id,
      label: toSafeText(label),
      isOn: !offGroups.includes(getGroupId({ part: part.id, group: id })),
      ...(note === undefined ? {} : { note: toSafeText(note) }),
      ...(warning === undefined ? {} : { warning: toSafeText(warning) })
    })),
    // For a `files` part the group is also the first folder of the key.
    groupOf: (key) => byKey.get(key) ?? [...groups.keys()].find((id) => key.startsWith(`${id}/`))
  }
}

export function collectEntries({
  part,
  local,
  repoPart,
  bases
}: Sides & { bases: Map<string, Base> }): Entry[] {
  const localItems = new Map(local.items.map((item) => [item.key, item]))
  const keys = new Set([...localItems.keys(), ...repoPart.values.keys(), ...bases.keys()])
  return [...keys].flatMap((key): Entry[] => {
    const here = localItems.get(key) ?? null
    const repo = repoPart.values.get(key) ?? null
    const isUnusable = repo !== null && !isKnown({ part, key, content: repo.content })
    if ((isUnusable && here === null) || isRefused({ key, refused: repoPart.refused })) return []
    const described = here || !repo ? null : part.describeRepoItem({ key, content: repo.content })
    return [
      {
        key,
        label: here?.label ?? described?.label ?? key,
        group: here?.group ?? described?.group?.id,
        isUnusable,
        here,
        repo,
        hereHash: here && hashValue({ value: here, storage: part.storage }),
        repoHash: repo && hashValue({ value: repo, storage: part.storage }),
        base: bases.get(key) ?? null
      }
    ]
  })
}

function isKnown({ part, key, content }: { part: SyncPart; key: string; content: string }): boolean {
  return part.isKnownRepoItem?.({ key, content }) ?? true
}

function isRefused({ key, refused }: { key: string; refused: string[] }): boolean {
  return refused.some((path) => path === '' || key === path || key.startsWith(`${path}/`))
}
