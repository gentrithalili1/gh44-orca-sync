import { afterEach, assert, beforeEach, test } from 'orca/testing'

import type { SyncContext } from './part'
import { getAccount } from './repo'
import { createWorld, readAllFiles, type World } from './testing'

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

const PRIVATE = { isPrivate: true, visibility: 'private' }
const SETTINGS = { 'terminal.fontSize': 14 }

test('create makes a private repo, connects and changes nothing yet', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  const before = await computer.worker.request('sync.check')
  assert.deepEqual(before, {
    status: 'notConnected',
    login: 'acme',
    suggestedName: 'gh44-orca-data',
    found: null
  })

  const state = await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  assert(state.status === 'ready')
  assert.equal(state.repo, world.repoName)
  assert.deepEqual(world.github.read().repos[world.repoName], { isPrivate: true, visibility: 'private' })
  assert.deepEqual(state.changes, [])
  assert.equal((await world.repoGit('for-each-ref')).trim(), '')
  assert.deepEqual(await computer.readSettings(), SETTINGS)
})

test('create refuses a name that is taken or unsafe', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await assert.rejects(computer.worker.request('repo.create', { name: 'gh44-orca-data' }), /repo_exists: /)
  for (const name of ['-x', '..', '.', 'a/b/c', 'a b', '--public', 'someone/else', '', 'a;b']) {
    await assert.rejects(computer.worker.request('repo.create', { name }), /invalid_name: /)
  }
})

test('a second computer finds the repo and connects to it', async () => {
  const first = await world.addComputer({ settings: SETTINGS })
  await first.worker.request('repo.create', { name: 'gh44-orca-data' })
  await first.worker.request('settingsFile.check')
  await first.sync()

  const second = await world.addComputer({ settings: { 'terminal.fontSize': 20 } })
  const found = await second.worker.request('sync.check')
  assert(found.status === 'notConnected')
  assert.equal(found.found?.fullName, world.repoName)
  assert.equal(typeof found.found?.syncedAt, 'number')

  const state = await second.worker.request('repo.connect', { repo: 'gh44-orca-data' })
  assert(state.status === 'ready')
  assert.deepEqual(
    state.changes.map(({ direction, detail }) => [direction, detail]),
    [['down', '20 → 14']]
  )
})

test('signed out and missing repos are told apart', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await assert.rejects(computer.worker.request('repo.connect', { repo: 'acme/nothing' }), /repo_not_found: /)
  world.github.update({ repos: { 'acme/open': { isPrivate: false, visibility: 'public' } } })
  await assert.rejects(computer.worker.request('repo.connect', { repo: 'acme/open' }), /repo_not_private: /)
  world.github.update({ isSignedIn: false })
  assert.deepEqual(await computer.worker.request('sync.check'), {
    status: 'signedOut',
    command: 'gh auth login',
    reason: 'notSignedIn'
  })
})

test('a repo that is public, internal, gone or not verifiable stops the sync', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  const stoppedReason = async (): Promise<string> => {
    const state = await computer.worker.request('sync.check')
    assert(state.status === 'stopped')
    assert.equal(state.url, 'https://github.com/acme/gh44-orca-data')
    const applied = await computer.worker.request('sync.apply', { changeIds: ['x'] })
    assert.equal(applied.status, 'stopped')
    return state.reason
  }
  world.github.update({ repos: { [world.repoName]: { isPrivate: false, visibility: 'public' } } })
  assert.equal(await stoppedReason(), 'public')
  world.github.update({ repos: { [world.repoName]: { isPrivate: true, visibility: 'internal' } } })
  assert.equal(await stoppedReason(), 'public')
  world.github.update({ repos: { [world.repoName]: { ...PRIVATE, hasPages: true } } })
  assert.equal(await stoppedReason(), 'publicPages')
  world.github.update({ repos: { [world.repoName]: { ...PRIVATE, fullName: 'scout/gh44-orca-data' } } })
  assert.equal(await stoppedReason(), 'moved')
  world.github.update({ repos: {} })
  assert.equal(await stoppedReason(), 'missing')
  world.github.update({ repoError: 500 })
  assert.equal(await stoppedReason(), 'unverified')
  world.github.update({ repoError: null, isOffline: true })
  assert.equal(await stoppedReason(), 'unverified')
  assert.equal((await world.repoGit('for-each-ref')).trim(), '')
})

test('a repo that turns public after the check gets no upload and changes nothing here', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('settingsFile.check')
  await computer.sync()
  const commit = await world.repoGit('rev-parse', 'main')
  await computer.writeSettings({ 'terminal.fontSize': 15 })
  const { changes } = await computer.check()

  // The first question in apply is still answered with "private", the one before the push is not.
  world.github.update({ surprise: { callsLeft: 1, makePublic: world.repoName } })
  const state = await computer.worker.request('sync.apply', {
    changeIds: changes.map(({ id }) => id)
  })
  assert.equal(state.status, 'stopped')
  assert.equal(await world.repoGit('rev-parse', 'main'), commit)
})

test('commits carry no real email, and the clone keeps no sign-in', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('settingsFile.check')
  await computer.sync()
  const people = await world.repoGit('log', '--format=%an|%ae|%cn|%ce', 'main')
  assert.equal(people.trim(), 'acme|acme@users.noreply.github.com|acme|acme@users.noreply.github.com')
  const files = await readAllFiles(`${computer.home}/.gh44-orca-sync`)
  assert(!files.includes('person@example.com'))
  assert(!files.includes('password'))
})

test('disconnect forgets the repo here and leaves it on GitHub', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('settingsFile.check')
  await computer.sync()
  const state = await computer.worker.request('repo.disconnect')
  assert(state.status === 'notConnected')
  assert.equal(state.found?.fullName, world.repoName)
  assert.deepEqual(await computer.readSettings(), SETTINGS)
})

test('an expired second account does not sign the person out', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  world.github.update({ hasExpiredAccount: true })
  assert.equal((await computer.worker.request('sync.check')).status, 'notConnected')
})

test('a GitHub outage is not taken for being signed out', async () => {
  const run = async ({ args }: { args: string[] }) => ({
    code: 1,
    stdout: '',
    stderr: args[0] === 'api' ? 'gh: Service Unavailable (HTTP 503)' : 'Failed to log in to github.com'
  })
  const context: SyncContext = {
    home: '/nowhere',
    platform: 'darwin',
    hostId: 'one',
    run,
    store: { get: async () => null, set: async () => undefined },
    log: () => undefined
  }
  assert.deepEqual(await getAccount(context), { status: 'offline' })
})

test('a repo with other files is refused and not saved, one with only a readme is fine', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  const connect = () => computer.worker.request('repo.connect', { repo: world.repoName })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('repo.disconnect')
  assert.equal((await connect()).status, 'ready')
  await computer.worker.request('repo.disconnect')

  await world.commitToRepo({
    hasMarker: false,
    files: ['README.md', 'LICENSE', '.gitignore', '.gitattributes'].map((path) => ({ path, text: 'x' }))
  })
  assert.equal((await connect()).status, 'ready')
  await computer.worker.request('repo.disconnect')

  await world.commitToRepo({
    hasMarker: false,
    files: [{ path: 'settings.json', text: '{"terminal.fontSize":9}' }]
  })
  await assert.rejects(connect(), /repo_not_empty: /)
  assert.equal((await computer.worker.request('sync.check')).status, 'notConnected')
})

test('files that arrive in a repo without our marker are never read as synced data', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await world.commitToRepo({
    hasMarker: false,
    files: [{ path: 'settings.json', text: '{"terminal.fontSize":9}' }]
  })
  await assert.rejects(computer.check(), /repo_not_empty: /)
})

test('connecting refuses pages and an old name, and saves the spelling of GitHub', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('repo.disconnect')
  const connect = (repo: string) => computer.worker.request('repo.connect', { repo })
  const { repos } = world.github.read()
  world.github.update({
    repos: {
      ...repos,
      'acme/site': { ...PRIVATE, hasPages: true },
      'acme/old': { ...PRIVATE, fullName: 'acme/new' },
      'Acme/GH44-orca-data': { ...PRIVATE, fullName: world.repoName }
    }
  })
  await assert.rejects(connect('acme/site'), /repo_has_pages: /)
  await assert.rejects(connect('acme/old'), /repo_not_found: /)
  const state = await connect('Acme/GH44-orca-data')
  assert(state.status === 'ready')
  assert.equal(state.repo, world.repoName)
})

test('a damaged marker is named, on connecting and on checking', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await world.commitToRepo({ files: [{ path: 'gh44-orca-sync.json', text: '{ "version":' }] })
  const damaged = /git_failed: gh44-orca-sync\.json in the repo is damaged\. Restore it on GitHub/
  await assert.rejects(computer.check(), damaged)
  await computer.worker.request('repo.disconnect')
  await assert.rejects(computer.worker.request('repo.connect', { repo: world.repoName }), damaged)
})

test('a repo that can not be used does not lose the current connection', async () => {
  const computer = await world.addComputer({ settings: SETTINGS })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await assert.rejects(computer.worker.request('repo.connect', { repo: 'acme/nothing' }), /repo_not_found: /)
  const state = await computer.check()
  assert.equal(state.repo, world.repoName)
})
