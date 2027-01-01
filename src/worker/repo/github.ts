import type { AppState, StopReason } from '../../protocol'
import { PROGRAM_MISSING_CODE } from '../context'
import type { RunResult, SyncContext } from '../part'
import { createSyncError, isRecord, parseJson } from '../safety'
import { assertOwnRepo, MARKER_FILE, parseMarker, type Marker } from './marker'
import { isSafeHalf, type RepoName } from './repo-name'

export const SUGGESTED_NAME = 'gh44-orca-data'
const SIGN_IN_COMMAND = 'gh auth login'
const DEFAULT_BRANCH = 'main'
const OFFLINE = /error connecting|timeout trying|dial tcp|could not resolve|no such host|network is/i
/** GitHub answered, but not about the sign-in: a rate limit or an outage. */
const UNAVAILABLE = /HTTP (?:403|429|5\d\d)/
const NOT_FOUND = /HTTP 404/
const NAME_TAKEN = /already exists/i
/** A new repo can take a moment to show up. */
const NEW_REPO_TRIES = 4
const NEW_REPO_WAIT_MS = 700

export type Account =
  | { status: 'signedIn'; login: string }
  | { status: 'offline' }
  | Extract<AppState, { status: 'signedOut' }>

export type RepoCheck =
  | { status: 'private'; fullName: string; branch: string }
  | { status: 'stopped'; reason: StopReason }

export async function getAccount(context: SyncContext): Promise<Account> {
  const user = await context.run({ program: 'gh', args: ['api', 'user'] })
  if (user.code === 0) {
    const profile = parseJson(user.stdout)
    const login = isRecord(profile) ? profile.login : null
    // The login ends up in commands and URLs.
    return typeof login === 'string' && isSafeHalf(login)
      ? { status: 'signedIn', login }
      : { status: 'offline' }
  }
  if (user.code === PROGRAM_MISSING_CODE)
    return { status: 'signedOut', command: SIGN_IN_COMMAND, reason: 'ghMissing' }
  // Only explains the failure: it also fails for a second account whose sign-in has expired.
  const auth = await context.run({ program: 'gh', args: ['auth', 'status', '--hostname', 'github.com'] })
  const isOffline =
    auth.code === 0 ||
    UNAVAILABLE.test(user.stderr) ||
    OFFLINE.test(`${user.stderr}${auth.stdout}${auth.stderr}`)
  return isOffline
    ? { status: 'offline' }
    : { status: 'signedOut', command: SIGN_IN_COMMAND, reason: 'notSignedIn' }
}

/** Anything but a clear "private" stops the sync. */
export async function checkRepo({
  context,
  fullName
}: {
  context: SyncContext
  fullName: string
}): Promise<RepoCheck> {
  const result = await context.run({ program: 'gh', args: ['api', `repos/${fullName}`] })
  return readRepoCheck({ result, fullName })
}

function readRepoCheck({ result, fullName }: { result: RunResult; fullName: string }): RepoCheck {
  if (result.code !== 0) {
    return { status: 'stopped', reason: NOT_FOUND.test(result.stderr) ? 'missing' : 'unverified' }
  }
  const repo = parseJson(result.stdout)
  if (!isRecord(repo) || typeof repo.private !== 'boolean' || typeof repo.full_name !== 'string') {
    return { status: 'stopped', reason: 'unverified' }
  }
  // An internal repo is "private" to GitHub, but a whole company can read it.
  const isPrivate = repo.private && (repo.visibility === undefined || repo.visibility === 'private')
  if (!isPrivate) return { status: 'stopped', reason: 'public' }
  // GitHub also answers for the old name after a rename or a transfer.
  if (repo.full_name.toLowerCase() !== fullName.toLowerCase()) return { status: 'stopped', reason: 'moved' }
  // The site of a private repo can be public.
  if (repo.has_pages === true) return { status: 'stopped', reason: 'publicPages' }
  return { status: 'private', fullName: repo.full_name, branch: readBranch(repo.default_branch) }
}

function readBranch(branch: unknown): string {
  const isSafe =
    typeof branch === 'string' && /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(branch) && !branch.includes('..')
  return isSafe ? branch : DEFAULT_BRANCH
}

/** The person's own repo with the suggested name, when it already holds synced data. */
export async function findSyncedRepo({
  context,
  login
}: {
  context: SyncContext
  login: string
}): Promise<{ fullName: string; syncedAt: number | null } | null> {
  const fullName = `${login}/${SUGGESTED_NAME}`
  const [repo, marker] = await Promise.all([
    checkRepo({ context, fullName }),
    readMarker({ context, fullName })
  ])
  return repo.status === 'private' && marker?.status === 'ok'
    ? { fullName: repo.fullName, syncedAt: marker.syncedAt }
    : null
}

/** Looks at the repo on GitHub, before anything about it is saved here. */
export async function assertUsableRepo({
  context,
  fullName
}: {
  context: SyncContext
  fullName: string
}): Promise<void> {
  const [marker, paths] = await Promise.all([
    readMarker({ context, fullName }),
    listRoot({ context, fullName })
  ])
  if (!marker || !paths) {
    throw createSyncError({
      code: 'git_failed',
      text: 'GitHub could not show what the repo holds. Try again.'
    })
  }
  assertOwnRepo({ marker, paths })
}

/** Null when GitHub gave no clear answer. */
async function readMarker({
  context,
  fullName
}: {
  context: SyncContext
  fullName: string
}): Promise<Marker | null> {
  const file = await context.run({
    program: 'gh',
    args: ['api', `repos/${fullName}/contents/${MARKER_FILE}`]
  })
  if (file.code !== 0) return NOT_FOUND.test(file.stderr) ? { status: 'none' } : null
  const content = parseJson(file.stdout)
  const text = isRecord(content) && typeof content.content === 'string' ? content.content : ''
  return parseMarker(Buffer.from(text, 'base64').toString('utf8'))
}

/** Names at the top of the repo. Null when GitHub gave no clear answer; an empty repo is a 404. */
async function listRoot({
  context,
  fullName
}: {
  context: SyncContext
  fullName: string
}): Promise<string[] | null> {
  const result = await context.run({ program: 'gh', args: ['api', `repos/${fullName}/contents`] })
  if (result.code !== 0) return NOT_FOUND.test(result.stderr) ? [] : null
  const entries = parseJson(result.stdout)
  if (!Array.isArray(entries)) return null
  return entries.map((entry) => (isRecord(entry) && typeof entry.name === 'string' ? entry.name : ''))
}

export async function createPrivateRepo({
  context,
  repo
}: {
  context: SyncContext
  repo: RepoName
}): Promise<void> {
  const { fullName } = repo
  const existing = await checkRepo({ context, fullName })
  // `moved` is the old name of a repo, which is free to use again.
  const isTaken =
    existing.status === 'private' || existing.reason === 'public' || existing.reason === 'publicPages'
  if (isTaken) throw createNameTakenError()

  const created = await context.run({ program: 'gh', args: ['repo', 'create', fullName, '--private'] })
  if (created.code !== 0) {
    if (NAME_TAKEN.test(created.stderr)) throw createNameTakenError()
    throw createSyncError({ code: 'git_failed', text: 'GitHub could not create the repo. Try again.' })
  }
  const check = await waitForRepo({ context, fullName })
  if (check.status === 'stopped') {
    throw createSyncError({
      code: check.reason === 'public' ? 'repo_not_private' : 'git_failed',
      text: 'The repo was created, but GitHub does not confirm that it is private. It was not connected.'
    })
  }
}

function createNameTakenError(): Error {
  return createSyncError({ code: 'repo_exists', text: 'You already have a repo with this name.' })
}

async function waitForRepo({
  context,
  fullName
}: {
  context: SyncContext
  fullName: string
}): Promise<RepoCheck> {
  let check = await checkRepo({ context, fullName })
  for (
    let tries = 1;
    tries < NEW_REPO_TRIES && check.status === 'stopped' && check.reason === 'missing';
    tries += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, NEW_REPO_WAIT_MS))
    check = await checkRepo({ context, fullName })
  }
  return check
}
