import { lstat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import { hasErrorCode } from './errors'

const MAX_PATH_LENGTH = 500
const CONTROL_CHARACTERS = /\p{Cc}/u
/** A drive letter or an alternate stream on Windows. */
const COLON = ':'

/** A path from the data repo: relative, with `/`, that can't leave its folder or reach into .git. */
export function isSafeRepoPath(path: string): boolean {
  if (path === '' || path.length > MAX_PATH_LENGTH) return false
  if (CONTROL_CHARACTERS.test(path) || path.includes('\\') || path.includes(COLON)) return false
  return path
    .split('/')
    .every((segment) => segment !== '' && !/^\.{1,2}$/.test(segment) && !isGitFolder(segment))
}

/** Windows and macOS also open `.GIT`, `.git.` and `GIT~1` as the Git folder. */
function isGitFolder(segment: string): boolean {
  return /^(\.git|git~\d+)[. ]*$/i.test(
    segment.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
  )
}

export function isInside({ root, path }: { root: string; path: string }): boolean {
  const inner = relative(root, path)
  return inner !== '' && inner !== '..' && !inner.startsWith(`..${sep}`) && !/^([A-Za-z]:|[\\/])/.test(inner)
}

/** The absolute path of `path` under `root`; throws when it is unsafe or passes through a symlink. */
export async function resolveInside({ root, path }: { root: string; path: string }): Promise<string> {
  const target = join(root, ...path.split('/'))
  if (!isSafeRepoPath(path) || !isInside({ root, path: target })) throw new Error('Unsafe path')
  let current = root
  for (const segment of path.split('/')) {
    current = join(current, segment)
    if (await isSymlink(current)) throw new Error('Unsafe path')
  }
  return target
}

async function isSymlink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch (error) {
    if (hasErrorCode({ error, code: 'ENOENT' })) return false
    throw error
  }
}
