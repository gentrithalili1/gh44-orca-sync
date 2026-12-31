import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, mkdir, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { hasErrorCode } from './errors'

const PERMISSION_BITS = 0o777

export type FileRead =
  | { status: 'ok'; text: string }
  | { status: 'missing' }
  /** A link whose target is not there: not the same as having no file. */
  | { status: 'brokenLink' }

export async function readTextFile(path: string): Promise<FileRead> {
  try {
    return { status: 'ok', text: await readFile(path, 'utf8') }
  } catch (error) {
    if (!hasErrorCode({ error, code: 'ENOENT' })) throw error
    return { status: (await hasLinkAt(path)) ? 'brokenLink' : 'missing' }
  }
}

async function hasLinkAt(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch (error) {
    if (hasErrorCode({ error, code: 'ENOENT' })) return false
    throw error
  }
}

type WriteParams = {
  path: string
  data: string | Buffer
  /** Mode of a new file; an existing file keeps its own. */
  mode: number
  /** The text the change was made from. The write is refused when the file holds something else. */
  expected?: string | null
}

/** Replaces the file in one step, through a symlink when `path` is one. False: `expected` no longer matches. */
export async function writeFileAtomic({ path, data, mode, expected }: WriteParams): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true })
  const target = await findTarget(path)
  if (target.isExisting) await access(target.path, constants.W_OK)
  const temp = join(dirname(target.path), `.${basename(target.path)}.${randomUUID()}.tmp`)
  const fileMode = target.isExisting ? (await stat(target.path)).mode & PERMISSION_BITS : mode
  try {
    const handle = await open(temp, 'wx', fileMode)
    try {
      await handle.writeFile(data)
      await handle.chmod(fileMode)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (expected !== undefined && !(await isStill({ path, expected }))) return false
    await rename(temp, target.path)
    return true
  } finally {
    await rm(temp, { force: true })
  }
}

async function findTarget(path: string): Promise<{ path: string; isExisting: boolean }> {
  try {
    return { path: await realpath(path), isExisting: true }
  } catch (error) {
    if (!hasErrorCode({ error, code: 'ENOENT' }) || (await hasLinkAt(path))) throw error
    return { path, isExisting: false }
  }
}

async function isStill({ path, expected }: { path: string; expected: string | null }): Promise<boolean> {
  const current = await readTextFile(path)
  return current.status === 'ok'
    ? current.text === expected
    : expected === null && current.status === 'missing'
}
