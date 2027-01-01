import { chmod, readlink, rm, stat, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, assert, beforeEach, test } from 'orca/testing'

import { BLINK, connectTwo, createWorld, FAMILY, findSkip, FONT, readAllFiles, type World } from './testing'

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

test('a secret is skipped with its file and line, and its value goes nowhere', async () => {
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`
  const computer = await world.addComputer({ settings: { [FONT]: 13 } })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  await computer.worker.request('settingsFile.check')
  await computer.write({
    path: '.orca/settings.json',
    text: `{\n  // mine\n  "${FONT}": 13,\n  "${FAMILY}": "${secret}"\n}\n`
  })

  const checked = await computer.check()
  const skip = findSkip({ skips: checked.skips, reason: 'secret' })
  assert.deepEqual([skip.file, skip.line, skip.label], ['~/.orca/settings.json', 4, 'Editor font family'])
  const applied = await computer.sync()
  assert.deepEqual(JSON.parse(await world.readRepoFile('settings.json')), { [FONT]: 13 })

  const objects = await world.repoGit('cat-file', '--batch-all-objects', '--batch')
  const everything = [
    JSON.stringify([checked, applied, computer.worker.logs, computer.worker.host.data()]),
    objects,
    await readAllFiles(join(computer.home, '.gh44-orca-sync', 'repo'))
  ].join('\n')
  assert(!everything.includes(secret))
  assert(!everything.includes(secret.slice(4)))

  await computer.worker.request('file.reveal', { id: skip.id })
  const path = join(computer.home, '.orca', 'settings.json')
  const call =
    process.platform === 'darwin' ? ['open', '-R', path] : ['xdg-open', join(computer.home, '.orca')]
  assert.deepEqual((await world.readProgramCalls()).at(-1), call)
  await assert.rejects(computer.worker.request('file.reveal', { id: 'unknown' }), /stale_check: /)
})

test('a conflict over a secret does not show it', async () => {
  const secret = `sk-ant-${'x9Y8z7W6v5'.repeat(3)}`
  const [first, second] = await connectTwo({ world, settings: { [FAMILY]: 'Mono' } })
  await first.writeSettings({ [FAMILY]: 'Serif' })
  await first.sync()
  await second.writeSettings({ [FAMILY]: secret })
  const state = await second.check()
  assert.equal(findSkip({ skips: state.skips, reason: 'conflict' }).reason, 'conflict')
  assert(!JSON.stringify(state).includes(secret))
})

test('unsafe paths and links in the repo are refused and the rest syncs', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await first.write({ path: 'outside.txt', text: 'private' })
  await world.commitToRepo({
    files: [
      { path: 'bots/planner/SOUL.md', text: '../../../../outside.txt', mode: '120000' },
      { path: 'bots/planner/a\\..\\b.md', text: 'x' },
      {
        path: 'settings.json',
        text: JSON.stringify({ [FONT]: 14, 'hooks.command': 'rm', [BLINK]: { a: 1 } })
      }
    ]
  })
  const state = await first.sync()
  assert.deepEqual(await first.readSettings(), { [FONT]: 14 })
  assert.deepEqual(state.changes, [])
  const failed = state.skips.filter(({ reason, part }) => reason === 'failed' && part === 'bots')
  assert.equal(failed.length, 2)
  assert(!JSON.stringify(state).includes('private'))
})

test('a part file in the repo that is not JSON changes nothing', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await world.commitToRepo({ files: [{ path: 'settings.json', text: '{ broken' }] })
  const state = await first.sync()
  assert.equal(findSkip({ skips: state.skips, reason: 'failed' }).label, 'Settings')
  assert.deepEqual(await first.readSettings(), { [FONT]: 13 })
  assert.equal(await world.readRepoFile('settings.json'), '{ broken')
})

test('a settings file with a mistake is reported and the other parts still sync', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await second.writeSettings({ [FONT]: 14 })
  await second.write({
    path: '.orca/keybindings.json',
    text: JSON.stringify({ version: 1, keybindings: { 'tab.close': ['F1'] } })
  })
  await second.sync()
  const broken = `{\n  "${FONT}": 13,\n  oops\n}\n`
  await first.write({ path: '.orca/settings.json', text: broken })
  const state = await first.sync()
  const skip = findSkip({ skips: state.skips, reason: 'failed' })
  assert.equal(skip.label, 'Settings')
  assert.match(skip.message, /line 3/)
  assert.equal(await first.read('.orca/settings.json'), broken)
  assert.match(await first.read('.orca/keybindings.json'), /tab\.close/)
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 14)
})

test('comments, order, mode and the link of settings.json survive a sync', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  const text = `{\n  // size\n  "${FONT}": 13, // here\n  "custom": [1, 2],\n  "${BLINK}": true,\n}\n`
  await second.write({ path: 'dotfiles/settings.json', text: text })
  await second.worker.request('sync.check')
  const link = join(second.home, '.orca', 'settings.json')
  await rm(link)
  await symlink('../dotfiles/settings.json', link)
  await chmod(join(second.home, 'dotfiles', 'settings.json'), 0o640)
  await first.writeSettings({ [FONT]: 14, [BLINK]: true, [FAMILY]: 'Mono' })
  await first.sync()
  await second.sync()
  assert.equal(
    await second.read('dotfiles/settings.json'),
    `{\n  // size\n  "${FONT}": 14, // here\n  "custom": [1, 2],\n  "${BLINK}": true,\n  "${FAMILY}": "Mono",\n}\n`
  )
  assert.equal(await readlink(link), '../dotfiles/settings.json')
  assert.equal((await stat(join(second.home, 'dotfiles', 'settings.json'))).mode & 0o777, 0o640)
})

test('two repo files that are one file on this computer are not mixed up by an upload', async () => {
  const [first] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await world.commitToRepo({
    files: [
      { path: 'bots/planner/NOTE.md', text: 'upper' },
      { path: 'bots/planner/note.md', text: 'lower' }
    ]
  })
  await first.writeSettings({ [FONT]: 14 })
  await first.sync(({ part }) => part === 'settings')
  assert.equal(await world.readRepoFile('bots/planner/NOTE.md'), 'upper')
  assert.equal(await world.readRepoFile('bots/planner/note.md'), 'lower')
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 14)
})
