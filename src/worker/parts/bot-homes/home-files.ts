import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import type { Dirent, Stats } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { ApplyInput } from '../../part'
import { toBytes } from '../../repo'
import { hasErrorCode } from '../../safety'
import { isSafeSegment } from './utils/bot-keys'
import { isText, MAX_FILE_BYTES } from './utils/content'

export const LEFT_OUT = 'The file here is left out of the sync, so it was not replaced.'
const DEFAULT_MODE = 0o644
const PERMISSION_BITS = 0o777

/** A file or folder by its path parts under `root`, so no part can hide a `..` or a separator. */
export type HomePath = { root: string; path: string[] }

async function statEntry(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if (hasErrorCode({ error, code: 'ENOENT' }) || hasErrorCode({ error, code: 'ENOTDIR' })) return null
    throw error
  }
}

const isRealFolder = async (path: string): Promise<boolean> => (await statEntry(path))?.isDirectory() ?? false

/** True when `root` and every folder on the way exist and none is a symlink. */
async function hasRealFolders(params: HomePath): Promise<boolean> {
  let folder = params.root
  if (!(await isRealFolder(folder))) return false
  for (const segment of params.path) {
    folder = join(folder, segment)
    if (!isSafeSegment(segment) || !(await isRealFolder(folder))) return false
  }
  return true
}

/** The absolute path of a regular file reached without a symlink, or null. */
export async function findRegularFile(params: HomePath): Promise<{ path: string; size: number } | null> {
  const name = params.path.at(-1)
  if (name === undefined || !isSafeSegment(name)) return null
  if (!(await hasRealFolders({ root: params.root, path: params.path.slice(0, -1) }))) return null
  const path = join(params.root, ...params.path)
  const stats = await statEntry(path)
  return stats?.isFile() ? { path, size: stats.size } : null
}

/** Null when it is missing, over `maxBytes`, no regular file, or behind a symlink. */
export async function readHomeFile(params: HomePath & { maxBytes: number }): Promise<Buffer | null> {
  const file = await findRegularFile(params)
  if (!file || file.size > params.maxBytes) return null
  // O_NOFOLLOW is missing on Windows, where the check above stands alone.
  const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

export type TextRead = { status: 'read'; text: string } | { status: 'missing' } | { status: 'leftOut' }

/** True when a link, or a folder in place of a file, stands where `path` goes. */
export async function hasLinkInWay(params: HomePath): Promise<boolean> {
  let current = params.root
  for (const [index, segment] of params.path.entries()) {
    current = join(current, segment)
    const stats = await statEntry(current)
    if (!stats) return false
    const isLast = index === params.path.length - 1
    if (isLast ? !stats.isFile() : !stats.isDirectory()) return true
  }
  return false
}

/** `leftOut`: something is there, but a link, over 1 MB or not text, so it does not sync. */
export async function readTextInHome(params: HomePath): Promise<TextRead> {
  if (!(await findRegularFile(params)))
    return { status: (await hasLinkInWay(params)) ? 'leftOut' : 'missing' }
  const bytes = await readHomeFile({ ...params, maxBytes: MAX_FILE_BYTES })
  return bytes && isText(bytes) ? { status: 'read', text: bytes.toString('utf8') } : { status: 'leftOut' }
}

/** Sorted by name, or empty when it is missing or behind a symlink. */
export async function listHomeFolder(params: HomePath): Promise<Dirent[]> {
  if (!(await hasRealFolders(params))) return []
  const entries = await readdir(join(params.root, ...params.path), { withFileTypes: true })
  return entries.toSorted((one, other) => (one.name < other.name ? -1 : 1))
}

/** Null for `expected` means that no file may be there. */
async function isStill(params: HomePath & { expected: Buffer | null }): Promise<boolean> {
  const { root, path, expected } = params
  const stats = await statEntry(join(root, ...path))
  if (!stats || !expected) return !stats && !expected
  const current = await readHomeFile({ root, path, maxBytes: expected.length })
  return current?.equals(expected) ?? false
}

/**
 * Replaces the file in one step and keeps its mode. False when it no longer holds `expected`. Unlike
 * `writeFileAtomic`, which writes through a symlink, this throws rather than follow one.
 */
export async function writeHomeFile(
  params: HomePath & { bytes: Buffer; expected: Buffer | null }
): Promise<boolean> {
  const { root, path, bytes, expected } = params
  if (path.length === 0 || !path.every(isSafeSegment)) throw new Error('This path is not allowed.')
  if (!(await isRealFolder(root))) throw new Error("The bot's folder is missing.")
  let folder = root
  for (const segment of path.slice(0, -1)) {
    folder = join(folder, segment)
    if (!(await statEntry(folder))) await mkdir(folder)
    if (!(await isRealFolder(folder))) throw new Error('A folder on the way is a link or a file.')
  }
  const target = join(root, ...path)
  const current = await statEntry(target)
  if (current && !current.isFile()) throw new Error('A link or folder has this name here.')
  const mode = current ? current.mode & PERMISSION_BITS : DEFAULT_MODE
  const draft = join(folder, `.${randomUUID()}.gh44-tmp`)
  try {
    const handle = await open(draft, 'wx', mode)
    try {
      await handle.writeFile(bytes)
      await handle.chmod(mode)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!(await isStill({ root, path, expected }))) return false
    await rename(draft, target)
    return true
  } finally {
    await rm(draft, { force: true })
  }
}

/** Writes over exactly what the person was shown, and throws when something else is there. */
export async function replaceHomeFile(
  params: HomePath & { bytes: Buffer; expected: ApplyInput['expected'] }
): Promise<void> {
  const expected = params.expected && toBytes(params.expected)
  if (!(await writeHomeFile({ ...params, expected }))) {
    throw new Error('It changed on this computer meanwhile. Check again.')
  }
}
