import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'

import { mountWorker, type TestWorker } from 'orca/testing'

import type { AppState, Change } from '../../protocol'
import * as main from '../main'
import { writeStandIns, type GithubState } from './stand-ins'

const run = promisify(execFile)
/** Orca's old names, for the few settings the tests use. */
const RENAMES = {
  terminalFontSize: 'terminal.fontSize',
  terminalCursorBlink: 'terminal.cursorBlink',
  editorFontFamily: 'editor.fontFamily'
}
const ORCA_POLL_MS = 10
const MARKER: OutsideCommit['files'][number] = {
  path: 'gh44-orca-sync.json',
  text: '{ "version": 1, "syncedAt": 1 }'
}

type ReadyState = Extract<AppState, { status: 'ready' }>

export type Computer = {
  home: string
  worker: TestWorker
  check: () => Promise<ReadyState>
  /** Applies the changes `pick` keeps, all of them without it. */
  sync: (pick?: (change: Change) => boolean) => Promise<ReadyState>
  readSettings: () => Promise<Record<string, unknown>>
  writeSettings: (settings: Record<string, unknown>) => Promise<void>
  read: (path: string) => Promise<string>
  write: (params: { path: string; text: string }) => Promise<void>
}

type OutsideCommit = {
  files: { path: string; text: string; mode?: string }[]
  ref?: string
  /** False for a repo that is not ours. */
  hasMarker?: boolean
}

export type World = {
  repoName: string
  github: { read: () => GithubState; update: (change: Partial<GithubState>) => void }
  addComputer: (options?: {
    settings?: Record<string, unknown>
    isSettingsFileOn?: boolean
  }) => Promise<Computer>
  /** Runs git in the stand-in for the repo on GitHub. */
  repoGit: (...args: string[]) => Promise<string>
  readRepoFile: (path: string) => Promise<string>
  /** Every call of open, xdg-open and launchctl. */
  readProgramCalls: () => Promise<string[][]>
  /** Commits files as somebody else would; `mode` 120000 makes a link. Returns the commit. */
  commitToRepo: (params: OutsideCommit) => Promise<string>
  dispose: () => Promise<void>
}

/** Stands in for GitHub and for the computers that sync through it. */
export async function createWorld(): Promise<World> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gh44-orca-sync-')))
  const bin = join(root, 'bin')
  const hub = join(root, 'hub')
  const repoName = 'acme/gh44-orca-data'
  const gitDir = join(hub, 'repos', `${repoName}.git`)
  const statePath = join(hub, 'state.json')
  await writeStandIns(bin)
  await mkdir(join(hub, 'repos', 'acme'), { recursive: true })
  const github = {
    read: (): GithubState => JSON.parse(readFileSync(statePath, 'utf8')),
    update: (change: Partial<GithubState>): void =>
      writeFileSync(statePath, JSON.stringify({ ...github.read(), ...change }))
  }
  writeFileSync(
    statePath,
    JSON.stringify({
      login: 'acme',
      isSignedIn: true,
      isOffline: false,
      repoError: null,
      repos: {},
      hasExpiredAccount: false,
      surprise: null
    })
  )
  const before = { ...process.env }
  Object.assign(process.env, {
    PATH: [bin, dirname(process.execPath), before.PATH].join(delimiter),
    ORCA_CLI_COMMAND: join(bin, 'orca'),
    GH44_TEST_GITHUB: hub,
    // Must never reach a commit.
    GIT_AUTHOR_EMAIL: 'person@example.com',
    GIT_COMMITTER_EMAIL: 'person@example.com',
    EMAIL: 'person@example.com'
  })
  const timers: NodeJS.Timeout[] = []

  async function repoGit(...args: string[]): Promise<string> {
    return (await run('git', ['--git-dir', gitDir, ...args])).stdout
  }

  async function commitToRepo({
    files: given,
    ref = 'refs/heads/main',
    hasMarker = true
  }: OutsideCommit): Promise<string> {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: join(root, 'outside-index'),
      GIT_AUTHOR_NAME: 'x',
      GIT_COMMITTER_NAME: 'x'
    }
    await rm(env.GIT_INDEX_FILE, { force: true })
    const git = async (...args: string[]): Promise<string> =>
      (await run('git', ['--git-dir', gitDir, ...args], { env })).stdout.trim()
    const parent = await git('for-each-ref', '--format=%(objectname)', 'refs/heads/main')
    if (parent) await git('read-tree', parent)
    const isMarkerDue = hasMarker && (await git('ls-files', MARKER.path)) === ''
    const files = isMarkerDue ? [MARKER, ...given] : given
    for (const [index, { path, text, mode = '100644' }] of files.entries()) {
      const blobPath = join(root, `blob-${index}`)
      await writeFile(blobPath, text)
      const blob = await git('hash-object', '-w', blobPath)
      await git('update-index', '--add', '--cacheinfo', `${mode},${blob},${path}`)
    }
    const tree = await git('write-tree')
    const commit = await git('commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'outside')
    await git('update-ref', ref, commit)
    return commit
  }

  async function addComputer({
    settings,
    isSettingsFileOn = true
  }: { settings?: Record<string, unknown>; isSettingsFileOn?: boolean } = {}): Promise<Computer> {
    const home = await mkdtemp(join(root, 'home-'))
    const settingsPath = join(home, '.orca', 'settings.json')
    await mkdir(join(home, '.orca'))
    await writeFile(
      join(home, '.gitconfig'),
      `[url "${join(hub, 'repos')}/"]\n\tinsteadOf = https://github.com/\n`
    )
    process.env.HOME = home
    const worker = await mountWorker(main)
    const computer: Computer = {
      home,
      worker,
      check: async () => assertReady(await worker.request('sync.check')),
      sync: async (pick = () => true) => {
        const state = await computer.check()
        const changeIds = state.changes.filter(pick).map(({ id }) => id)
        return assertReady(await worker.request('sync.apply', { changeIds }))
      },
      readSettings: async () => JSON.parse(await readFile(settingsPath, 'utf8')),
      writeSettings: (next) => writeFile(settingsPath, `${JSON.stringify(next, null, 2)}\n`),
      read: (path) => readFile(join(home, path), 'utf8'),
      write: async ({ path, text }) => {
        await mkdir(dirname(join(home, path)), { recursive: true })
        await writeFile(join(home, path), text)
      }
    }
    if (settings) await computer.writeSettings(settings)
    if (isSettingsFileOn) timers.push(startOrca(settingsPath))
    return computer
  }

  return {
    repoName,
    github,
    addComputer,
    repoGit,
    readRepoFile: (path) => repoGit('show', `main:${path}`),
    readProgramCalls: async () =>
      (await readFile(join(hub, 'programs.log'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    commitToRepo,
    dispose: async () => {
      timers.forEach((timer) => clearInterval(timer))
      for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name]
      Object.assign(process.env, before)
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}

/** What Orca does with its settings file turned on: it gives old key names their new one. */
function startOrca(settingsPath: string): NodeJS.Timeout {
  return setInterval(() => {
    try {
      const text = readFileSync(settingsPath, 'utf8')
      const next = Object.entries(RENAMES).reduce(
        (result, [from, to]) => result.replace(`"${from}"`, `"${to}"`),
        text
      )
      if (next !== text) writeFileSync(settingsPath, next)
    } catch {
      // No file yet.
    }
  }, ORCA_POLL_MS)
}

export function assertReady(state: AppState): ReadyState {
  if (state.status !== 'ready') throw new Error(`Expected a ready state, got ${JSON.stringify(state)}`)
  return state
}

/** Every file under a folder as one text, to look for something that must not be there. */
export async function readAllFiles(folder: string): Promise<string> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  const texts = await Promise.all(
    files.map((entry) => readFile(join(entry.parentPath, entry.name), 'latin1'))
  )
  return texts.join('\n')
}
