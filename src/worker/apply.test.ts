import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, assert, beforeEach, test } from 'orca/testing'

import { BLINK, connectTwo, createWorld, FONT, type World } from './testing'

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

test('a change that is no longer the one shown is not applied', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await first.writeSettings({ [FONT]: 14 })
  const { changes } = await first.check()
  await first.writeSettings({ [FONT]: 15 })
  const changeIds = changes.map(({ id }) => id)
  await assert.rejects(first.worker.request('sync.apply', { changeIds }), /stale_check: /)
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 13)
  assert.deepEqual(await first.readSettings(), { [FONT]: 15 })
})

test('a push the other computer was faster with asks for a new check and loses nothing', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  await first.writeSettings({ [FONT]: 14, [BLINK]: true })
  const { changes } = await first.check()
  const other = { path: 'settings.json', text: JSON.stringify({ [FONT]: 13, [BLINK]: false }) }
  const commit = await world.commitToRepo({ files: [other], ref: 'refs/prepared/other' })
  const gitDir = (await world.repoGit('rev-parse', '--absolute-git-dir')).trim()
  world.github.update({
    surprise: { callsLeft: 1, gitArgs: ['--git-dir', gitDir, 'update-ref', 'refs/heads/main', commit] }
  })
  const changeIds = changes.map(({ id }) => id)
  await assert.rejects(first.worker.request('sync.apply', { changeIds }), /stale_check: /)
  assert.equal((await world.repoGit('rev-parse', 'main')).trim(), commit)
  assert.deepEqual(await first.readSettings(), { [FONT]: 14, [BLINK]: true })

  await first.sync()
  assert.deepEqual(await first.readSettings(), { [FONT]: 14, [BLINK]: false })
  assert.deepEqual(JSON.parse(await world.readRepoFile('settings.json')), { [FONT]: 14, [BLINK]: false })
})

test('a refused push leaves this computer as it was', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  await second.writeSettings({ [FONT]: 13, [BLINK]: false })
  await second.sync()
  await first.writeSettings({ [FONT]: 14, [BLINK]: true })
  await world.repoGit('config', 'receive.maxInputSize', '1')
  const { changes } = await first.check()
  assert.equal(changes.length, 2)
  const changeIds = changes.map(({ id }) => id)
  await assert.rejects(first.worker.request('sync.apply', { changeIds }), /git_failed: /)
  assert.deepEqual(await first.readSettings(), { [FONT]: 14, [BLINK]: true })

  await world.repoGit('config', '--unset', 'receive.maxInputSize')
  await first.sync()
  assert.deepEqual(await first.readSettings(), { [FONT]: 14, [BLINK]: false })
})

test('local files are backed up before a change, and the newest ten backups stay', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13 } })
  const backups = join(second.home, '.gh44-orca-sync', 'backups')
  for (let day = 10; day < 22; day += 1) {
    await second.write({ path: `.gh44-orca-sync/backups/2026-01-${day}T10-00-00-000Z/old`, text: 'old' })
  }
  await second.write({ path: '.gh44-orca-sync/backups/my own/notes', text: 'mine' })
  await first.writeSettings({ [FONT]: 14 })
  await first.sync()
  const before = await second.read('.orca/settings.json')
  await second.sync()

  const names = (await readdir(backups)).filter((name) => name !== 'my own').toSorted()
  assert.equal(names.length, 10)
  assert.equal(names[0], '2026-01-13T10-00-00-000Z')
  assert.equal(await second.read(`.gh44-orca-sync/backups/${names.at(-1)}/.orca/settings.json`), before)
  assert.equal(await second.read('.gh44-orca-sync/backups/my own/notes'), 'mine')
  assert.equal((await stat(join(second.home, '.gh44-orca-sync'))).mode & 0o777, 0o700)
})

test('a check only reads', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await first.writeSettings({ [FONT]: 14 })
  const before = await first.read('.orca/settings.json')
  const commit = await world.repoGit('rev-parse', 'main')
  const { mtimeMs } = await stat(join(first.home, '.orca', 'settings.json'))
  await first.check()
  assert.equal(await first.read('.orca/settings.json'), before)
  assert.equal((await stat(join(first.home, '.orca', 'settings.json'))).mtimeMs, mtimeMs)
  assert.equal(await world.repoGit('rev-parse', 'main'), commit)
})

test('while a sync runs everything else is busy, and it finishes on its own', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await first.writeSettings({ [FONT]: 14 })
  const { changes } = await first.check()
  const input = { changeIds: changes.map(({ id }) => id) }
  const running = first.worker.request('sync.apply', input)
  await assert.rejects(first.worker.request('sync.apply', input), /busy: /)
  await assert.rejects(first.worker.request('sync.check'), /busy: /)
  await running
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 14)
  assert.deepEqual((await first.check()).changes, [])
})

test('a value that changed after the comparison is not written over', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13 } })
  const path = '.orca/keybindings.json'
  const toText = (key: string): string => JSON.stringify({ version: 1, keybindings: { 'tab.close': [key] } })
  await first.write({ path, text: toText('F1') })
  await first.sync()
  await second.sync()
  await first.write({ path, text: toText('F2') })
  await first.sync()
  const { changes } = await second.check()
  assert.equal(changes.length, 1)
  await second.write({ path, text: toText('F3') })
  const changeIds = changes.map(({ id }) => id)
  await assert.rejects(second.worker.request('sync.apply', { changeIds }), /stale_check: /)
  assert.match(await second.read(path), /F3/)
})

test('opening, connecting and checking never write to the settings file', async () => {
  const computer = await world.addComputer({ settings: { [FONT]: 13 } })
  const path = join(computer.home, '.orca', 'settings.json')
  const before = await stat(path)
  await computer.check().catch(() => undefined)
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  const state = await computer.check()
  const after = await stat(path)
  assert.deepEqual([after.mtimeMs, after.ino], [before.mtimeMs, before.ino])
  assert.deepEqual([state.settingsFile.status, state.changes], ['unknown', []])

  const checked = await computer.worker.request('settingsFile.check')
  assert(checked.status === 'ready')
  assert.equal(checked.settingsFile.status, 'on')
  assert.deepEqual(
    checked.changes.map(({ direction, detail }) => [direction, detail]),
    [['up', 'default → 13']]
  )
})
