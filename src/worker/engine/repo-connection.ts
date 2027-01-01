import type { AppState, StopReason } from '../../protocol'
import type { SyncContext, SyncPart } from '../part'
import {
  assertOwnRepo,
  assertUsableRepo,
  checkRepo,
  createClone,
  createPrivateRepo,
  findSyncedRepo,
  getAccount,
  getRepoUrl,
  parseRepoName,
  readRepoData,
  SUGGESTED_NAME,
  type Account,
  type Clone,
  type RepoData
} from '../repo'
import type { DataFolder } from './data-folder'
import type { SavedState } from './saved-state'
import { createConnectError, createNameError, createOfflineError } from './sync-errors'

/** A private repo that was just verified, with what it holds. */
export type Connection = {
  status: 'connected'
  fullName: string
  login: string
  clone: Clone
  /** The commit `data` was read from; null for an empty repo. */
  commit: string | null
  data: RepoData
}
export type Unconnected = Exclude<AppState, { status: 'ready' }>
type SignedOut = Extract<AppState, { status: 'signedOut' }>
type Stopped = Extract<AppState, { status: 'stopped' }>

export type RepoConnection = {
  open: () => Promise<Connection | Unconnected>
  readData: (clone: Clone) => Promise<RepoData>
  /** Saves which repo to use. Throws and keeps the current one when the new one can't be used. */
  choose: (input: string) => Promise<SignedOut | null>
  create: (name: string) => Promise<SignedOut | null>
  forget: () => Promise<void>
}

export function createRepoConnection({
  context,
  parts,
  saved,
  folder
}: {
  context: SyncContext
  parts: SyncPart[]
  saved: SavedState
  folder: DataFolder
}): RepoConnection {
  async function open(): Promise<Connection | Unconnected> {
    const repo = await saved.readRepo()
    const [account, check] = await Promise.all([
      getAccount(context),
      repo ? checkRepo({ context, fullName: repo.fullName }) : null
    ])
    if (account.status === 'signedOut') return account
    if (!repo || !check) {
      const login = requireLogin(account)
      const found = await findSyncedRepo({ context, login })
      return { status: 'notConnected', login, suggestedName: SUGGESTED_NAME, found }
    }
    const login = account.status === 'signedIn' ? account.login : repo.login
    const { fullName } = repo
    if (check.status === 'stopped' || account.status === 'offline') {
      const reason = check.status === 'stopped' ? check.reason : 'unverified'
      return createStopped({ fullName, login, reason })
    }
    await folder.prepare()
    const clone = createClone({ context, folder: folder.clonePath, fullName, login, branch: check.branch })
    const commit = await clone.refresh()
    return { status: 'connected', fullName, login, clone, commit, data: await readData(clone) }
  }

  async function readData(clone: Clone): Promise<RepoData> {
    const tree = await clone.listTree()
    const data = await readRepoData({ folder: folder.clonePath, tree, parts })
    assertOwnRepo({ marker: data.marker, paths: tree.map(({ path }) => path) })
    return data
  }

  async function choose(input: string): Promise<SignedOut | null> {
    const account = await getAccount(context)
    if (account.status === 'signedOut') return account
    const login = requireLogin(account)
    const { fullName } = parseName({ input, login })
    const check = await checkRepo({ context, fullName })
    if (check.status === 'stopped') throw createConnectError(check.reason)
    await assertUsableRepo({ context, fullName })
    await forget()
    // GitHub's own spelling, checked again since it goes into commands.
    await saved.writeRepo({ fullName: parseName({ input: check.fullName, login }).fullName, login })
    return null
  }

  async function create(name: string): Promise<SignedOut | null> {
    const account = await getAccount(context)
    if (account.status === 'signedOut') return account
    const login = requireLogin(account)
    const repo = parseName({ input: name, login })
    if (repo.owner.toLowerCase() !== login.toLowerCase()) throw createNameError()
    await createPrivateRepo({ context, repo })
    return choose(repo.fullName)
  }

  async function forget(): Promise<void> {
    await saved.writeRepo(null)
    await saved.writeWaiting({})
    await saved.writeSyncedAt(null)
    await folder.forget()
  }

  return { open, readData, choose, create, forget }
}

export function createStopped({
  fullName,
  login,
  reason
}: {
  fullName: string
  login: string
  reason: StopReason
}): Stopped {
  return { status: 'stopped', repo: fullName, login, reason, url: getRepoUrl(fullName) }
}

function requireLogin(account: Exclude<Account, { status: 'signedOut' }>): string {
  if (account.status === 'signedIn') return account.login
  throw createOfflineError()
}

function parseName({
  input,
  login
}: {
  input: string
  login: string
}): NonNullable<ReturnType<typeof parseRepoName>> {
  const name = parseRepoName({ input, login })
  if (!name) throw createNameError()
  return name
}
