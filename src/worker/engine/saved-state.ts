import { PART_IDS, type PartId, type Todo } from '../../protocol'
import type { SyncContext } from '../part'
import { isRecord } from '../safety'

const KEYS = { repo: 'repo', selection: 'selection', waiting: 'waiting', syncedAt: 'syncedAt' } as const

export type SavedRepo = { fullName: string; login: string }
/** Only what differs from the default, so new bots and plugins start on. */
export type Selection = { parts: Partial<Record<PartId, boolean>>; offGroups: string[] }
/** To-dos left by an apply, by `part/key`, with the repo value they were for. */
export type Waiting = Record<string, { repoHash: string; todos: Todo[] }>

export type SavedState = {
  readRepo: () => Promise<SavedRepo | null>
  writeRepo: (repo: SavedRepo | null) => Promise<void>
  readSelection: () => Promise<Selection>
  writeSelection: (selection: Selection) => Promise<void>
  readWaiting: () => Promise<Waiting>
  writeWaiting: (waiting: Waiting) => Promise<void>
  readSyncedAt: () => Promise<number | null>
  writeSyncedAt: (syncedAt: number | null) => Promise<void>
}

export function createSavedState({ store }: Pick<SyncContext, 'store'>): SavedState {
  return {
    readRepo: async () => {
      const value = await store.get(KEYS.repo)
      return isRecord(value) && typeof value.fullName === 'string' && typeof value.login === 'string'
        ? { fullName: value.fullName, login: value.login }
        : null
    },
    writeRepo: (repo) => store.set({ key: KEYS.repo, value: repo }),
    readSelection: async () => readSelection(await store.get(KEYS.selection)),
    writeSelection: (selection) => store.set({ key: KEYS.selection, value: selection }),
    readWaiting: async () => readWaiting(await store.get(KEYS.waiting)),
    writeWaiting: (waiting) => store.set({ key: KEYS.waiting, value: waiting }),
    readSyncedAt: async () => {
      const value = await store.get(KEYS.syncedAt)
      return typeof value === 'number' ? value : null
    },
    writeSyncedAt: (syncedAt) => store.set({ key: KEYS.syncedAt, value: syncedAt })
  }
}

export function getGroupId({ part, group }: { part: PartId; group: string }): string {
  return `${part}/${group}`
}

function readSelection(value: unknown): Selection {
  if (!isRecord(value)) return { parts: {}, offGroups: [] }
  const saved = isRecord(value.parts) ? value.parts : {}
  const parts = Object.fromEntries(
    PART_IDS.flatMap((id) => (typeof saved[id] === 'boolean' ? [[id, saved[id]]] : []))
  )
  const offGroups = Array.isArray(value.offGroups)
    ? value.offGroups.filter((id) => typeof id === 'string')
    : []
  return { parts, offGroups }
}

function readWaiting(value: unknown): Waiting {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, entry]) =>
      isRecord(entry) && typeof entry.repoHash === 'string' && Array.isArray(entry.todos)
        ? [[id, { repoHash: entry.repoHash, todos: entry.todos.filter(isTodo) }]]
        : []
    )
  )
}

function isTodo(value: unknown): value is Todo {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.label === 'string' &&
    typeof value.help === 'string'
  )
}
