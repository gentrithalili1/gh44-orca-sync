import { lstat, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { PartId } from '../../protocol'
import type { SyncPart } from '../part'
import {
  hasErrorCode,
  isRecord,
  isSafeRepoPath,
  parseJson,
  PRIVATE_FILE_MODE,
  resolveInside,
  writeFileAtomic
} from '../safety'
import type { TreeEntry } from './clone'
import { formatMarker, MARKER_FILE, parseMarker, type Marker } from './marker'
import { readBytes, toBytes, type Value } from './value'

const REGULAR_FILE_MODES: readonly string[] = ['100644', '100755']
const MAX_FILE_BYTES = 10 * 1024 * 1024

export type RepoPart = {
  values: Map<string, Value>
  /** Paths that are not safe to use: links, `..` and the like. Nothing at or under them syncs. */
  refused: string[]
  /** The part's file can't be read, so nothing about it is known. */
  isBroken: boolean
}

export type RepoData = { marker: Marker; parts: Map<PartId, RepoPart> }

type PartShape = Pick<SyncPart, 'id' | 'storage'>

export async function readRepoData({
  folder,
  tree,
  parts
}: {
  folder: string
  tree: TreeEntry[]
  parts: PartShape[]
}): Promise<RepoData> {
  const markerEntry = tree.find(({ path }) => path === MARKER_FILE)
  const markerText = await readRegularFile({ folder, entry: markerEntry })
  const read = await Promise.all(
    parts.map(async (part): Promise<[PartId, RepoPart]> => [
      part.id,
      part.storage === 'json'
        ? await readJsonPart({ folder, tree, id: part.id })
        : await readFilesPart({ folder, tree, id: part.id })
    ])
  )
  return {
    marker: markerEntry ? parseMarker(markerText?.toString('utf8') ?? '') : { status: 'none' },
    parts: new Map(read)
  }
}

async function readRegularFile({
  folder,
  entry
}: {
  folder: string
  entry: TreeEntry | undefined
}): Promise<Buffer | null> {
  if (!entry || !REGULAR_FILE_MODES.includes(entry.mode) || entry.size > MAX_FILE_BYTES) return null
  const path = await resolveInside({ root: folder, path: entry.path })
  return (await lstat(path)).isFile() ? readFile(path) : null
}

async function readJsonPart({
  folder,
  tree,
  id
}: {
  folder: string
  tree: TreeEntry[]
  id: PartId
}): Promise<RepoPart> {
  const entry = tree.find(({ path }) => path === getJsonPath(id))
  if (!entry) return { values: new Map(), refused: [], isBroken: false }
  const bytes = await readRegularFile({ folder, entry })
  const map = bytes ? parseJson(bytes.toString('utf8')) : undefined
  if (!isRecord(map)) return { values: new Map(), refused: [], isBroken: true }
  const values = Object.entries(map).map(([key, value]): [string, Value] => [
    key,
    { content: JSON.stringify(value), encoding: 'utf8' }
  ])
  return { values: new Map(values), refused: [], isBroken: false }
}

async function readFilesPart({
  folder,
  tree,
  id
}: {
  folder: string
  tree: TreeEntry[]
  id: PartId
}): Promise<RepoPart> {
  const prefix = `${id}/`
  const values = new Map<string, Value>()
  const refused: string[] = []
  const seen = new Set<string>()
  for (const entry of tree) {
    if (entry.path === id) refused.push('')
    if (!entry.path.startsWith(prefix)) continue
    const key = entry.path.slice(prefix.length)
    // On macOS and Windows both names are one file, so its content could belong to either.
    const sameFileName = key.normalize('NFC').toLowerCase()
    const bytes =
      isSafeRepoPath(key) && !seen.has(sameFileName) ? await readRegularFile({ folder, entry }) : null
    seen.add(sameFileName)
    if (bytes) values.set(key, readBytes(bytes))
    else refused.push(key)
  }
  return { values, refused, isBroken: false }
}

export type RepoUpdate = { part: PartShape; key: string; value: Value | null }

/** Writes the clone's files and returns their paths. Entries this version doesn't know stay as they are. */
export async function writeRepoData({
  folder,
  updates,
  syncedAt
}: {
  folder: string
  updates: RepoUpdate[]
  syncedAt: number
}): Promise<string[]> {
  for (const { part, key, value } of updates.filter((update) => update.part.storage === 'files')) {
    const path = await resolveInside({ root: folder, path: `${part.id}/${key}` })
    if (value === null) await rm(path, { force: true })
    else await writeFileAtomic({ path, data: toBytes(value), mode: PRIVATE_FILE_MODE })
  }
  const jsonIds = new Set(updates.filter(({ part }) => part.storage === 'json').map(({ part }) => part.id))
  for (const id of jsonIds) {
    await writeJsonPart({ folder, id, updates: updates.filter(({ part }) => part.id === id) })
  }
  await writeFileAtomic({
    path: join(folder, MARKER_FILE),
    data: formatMarker(syncedAt),
    mode: PRIVATE_FILE_MODE
  })
  const paths = updates.map(({ part, key }) =>
    part.storage === 'json' ? getJsonPath(part.id) : `${part.id}/${key}`
  )
  return [...new Set([...paths, MARKER_FILE])]
}

async function writeJsonPart({
  folder,
  id,
  updates
}: {
  folder: string
  id: PartId
  updates: RepoUpdate[]
}): Promise<void> {
  const path = await resolveInside({ root: folder, path: getJsonPath(id) })
  const map = new Map(Object.entries(await readJsonFile(path)))
  for (const { key, value } of updates) {
    if (value === null) map.delete(key)
    else map.set(key, parseJson(value.content))
  }
  const sorted = Object.fromEntries([...map].toSorted(([a], [b]) => (a < b ? -1 : 1)))
  await writeFileAtomic({ path, data: `${JSON.stringify(sorted, null, 2)}\n`, mode: PRIVATE_FILE_MODE })
}

async function readJsonFile(path: string): Promise<Record<string, unknown>> {
  try {
    const map = parseJson(await readFile(path, 'utf8'))
    if (isRecord(map)) return map
  } catch (error) {
    if (hasErrorCode({ error, code: 'ENOENT' })) return {}
    throw error
  }
  throw new Error('The part file is not a JSON object')
}

function getJsonPath(id: PartId): string {
  return `${id}.json`
}
