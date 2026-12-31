import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { findProgram, PROGRAM_MISSING_CODE } from '../context'
import type { RunResult, SyncContext } from '../part'
import { createSyncError, hasSecret, PRIVATE_FOLDER_MODE } from '../safety'
import { getRepoUrl } from './repo-name'

const REMOTE_PREFIX = 'refs/remotes/origin/'
/** Wins over any .gitattributes, so no filter runs and files stay byte for byte. */
const ATTRIBUTES = '* -text -filter -ident -working-tree-encoding -diff -merge -eol\n'
const REFUSED_LOG_TEXT = 'output hidden'
const MAX_LOG_LENGTH = 200
/** Keeps the command line short enough for Windows. */
const MAX_PATHS_PER_COMMAND = 50

export type CloneTarget = {
  context: SyncContext
  folder: string
  fullName: string
  login: string
  branch: string
}

export type TreeEntry = { mode: string; path: string; size: number }
export type PushResult = 'pushed' | 'outdated' | 'failed'

/** Our own clone in the data folder. Nothing in it belongs to the person, so it can always be made again. */
export type Clone = {
  /** Brings the clone to the newest commit; null for an empty repo. */
  refresh: () => Promise<string | null>
  /** The commit the clone is at now; null for an empty repo. */
  getHead: () => Promise<string | null>
  listTree: () => Promise<TreeEntry[]>
  /** Commits only the given paths. False when none of them changed. */
  commit: (params: { message: string; paths: string[] }) => Promise<boolean>
  /** `base` is the commit the change was made on. */
  push: (base: string | null) => Promise<PushResult>
}

export function createClone(target: CloneTarget): Clone {
  const { context, folder, fullName, login, branch } = target
  const url = `${getRepoUrl(fullName)}.git`

  async function git(args: string[]): Promise<RunResult> {
    const gh = await findProgram({ program: 'gh', home: context.home, platform: context.platform })
    return context.run({
      program: 'git',
      args: [...getGitConfig({ login, ghPath: gh ?? 'gh' }), ...args],
      cwd: folder
    })
  }

  async function gitOrThrow(args: string[]): Promise<string> {
    const result = await git(args)
    if (result.code === 0) return result.stdout
    logFailure({ context, command: args.find((arg) => !arg.startsWith('-')) ?? '', result })
    throw createSyncError({
      code: 'git_failed',
      text:
        result.code === PROGRAM_MISSING_CODE
          ? 'Git is not installed. Install it, then check again.'
          : 'Git could not reach or read the repo. Check your connection, then try again.'
    })
  }

  async function getCommit(ref: string): Promise<string | null> {
    const result = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    return result.code === 0 ? result.stdout.trim() : null
  }

  async function fetchNewest(): Promise<string | null> {
    await gitOrThrow([
      'fetch',
      '--quiet',
      '--no-tags',
      '--prune',
      '--',
      url,
      `+refs/heads/*:${REMOTE_PREFIX}*`
    ])
    return getCommit(`${REMOTE_PREFIX}${branch}`)
  }

  async function discard(): Promise<void> {
    await rm(folder, { recursive: true, force: true })
  }

  async function ensureFolder(): Promise<void> {
    if (await isFolder(join(folder, '.git'))) return
    await discard()
    await mkdir(folder, { recursive: true, mode: PRIVATE_FOLDER_MODE })
    // No template, so a person's own hooks and settings stay out.
    await gitOrThrow(['init', '--quiet', '--template='])
    await mkdir(join(folder, '.git', 'info'), { recursive: true })
    await writeFile(join(folder, '.git', 'info', 'attributes'), ATTRIBUTES)
  }

  /** Leftovers of a sync that was cut off, or a commit that never reached GitHub. */
  async function isUsable(newest: string | null): Promise<boolean> {
    const status = await git(['status', '--porcelain', '--ignored'])
    if (status.code !== 0 || status.stdout !== '') return false
    return newest !== null || (await getCommit('HEAD')) === null
  }

  async function refresh(): Promise<string | null> {
    await ensureFolder()
    let newest = await fetchNewest()
    if (!(await isUsable(newest))) {
      await discard()
      await ensureFolder()
      newest = await fetchNewest()
    }
    if (newest !== null && (await getCommit('HEAD')) !== newest) {
      await gitOrThrow(['checkout', '--quiet', '--force', '--detach', newest])
    }
    return newest
  }

  async function listTree(): Promise<TreeEntry[]> {
    if ((await getCommit('HEAD')) === null) return []
    const output = await gitOrThrow(['ls-tree', '-r', '-z', '-l', '--full-tree', 'HEAD'])
    return output.split('\0').flatMap((line) => {
      const match = /^(\d{6}) \S+ \S+ +(\d+|-)\t([\s\S]+)$/.exec(line)
      return match?.[1] && match[3] ? [{ mode: match[1], size: Number(match[2]) || 0, path: match[3] }] : []
    })
  }

  async function commit({ message, paths }: { message: string; paths: string[] }): Promise<boolean> {
    for (let start = 0; start < paths.length; start += MAX_PATHS_PER_COMMAND) {
      const some = paths.slice(start, start + MAX_PATHS_PER_COMMAND)
      // Forced, since an ignore file must not leave a synced file behind.
      await gitOrThrow(['--literal-pathspecs', 'add', '--all', '--force', '--', ...some])
    }
    if ((await gitOrThrow(['diff', '--cached', '--name-only'])) === '') return false
    await gitOrThrow(['commit', '--quiet', '--no-verify', '-m', message])
    return true
  }

  async function push(base: string | null): Promise<PushResult> {
    const result = await git(['push', '--quiet', '--no-verify', '--', url, `HEAD:refs/heads/${branch}`])
    if (result.code === 0) return 'pushed'
    logFailure({ context, command: 'push', result })
    // Git's words differ by version and language, so look at what the repo holds now.
    const newest = await fetchNewest()
    if (newest !== null && newest === (await getCommit('HEAD'))) return 'pushed'
    return newest === base ? 'failed' : 'outdated'
  }

  return { refresh, getHead: () => getCommit('HEAD'), listTree, commit, push }
}

/** Passed with every command, so the person's own Git settings are neither used nor changed. */
export function getGitConfig({ login, ghPath }: { login: string; ghPath: string }): string[] {
  const helper = `!'${ghPath.replaceAll('\\', '/').replaceAll("'", String.raw`'\''`)}' auth git-credential`
  return [
    // The empty one clears every helper set elsewhere.
    'credential.helper=',
    `credential.helper=${helper}`,
    'core.hooksPath=/dev/null',
    'core.symlinks=false',
    'core.autocrlf=false',
    'core.fsmonitor=false',
    'commit.gpgsign=false',
    'push.gpgSign=false',
    'fetch.recurseSubmodules=false',
    'init.defaultBranch=main',
    `user.name=${login}`,
    `user.email=${login}@users.noreply.github.com`
  ].flatMap((setting) => ['-c', setting])
}

function logFailure({
  context,
  command,
  result
}: {
  context: SyncContext
  command: string
  result: RunResult
}): void {
  const text = result.stderr.trim()
  context.log(
    `git ${command} failed (${result.code}): ${hasSecret(text) ? REFUSED_LOG_TEXT : text.slice(0, MAX_LOG_LENGTH)}`
  )
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    // Not there yet: the caller makes it.
    return false
  }
}
