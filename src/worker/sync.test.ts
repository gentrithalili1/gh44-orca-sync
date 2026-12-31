import { afterEach, assert, beforeEach, test } from 'orca/testing'

import { BLINK, connectTwo, createWorld, findSkip, FONT, type World } from './testing'

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

test('a setting syncs both ways between two computers, deletes included', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  assert.deepEqual((await second.check()).changes, [])

  await first.writeSettings({ [FONT]: 14, [BLINK]: true })
  assert.deepEqual((await first.sync()).changes, [])
  const seen = await second.check()
  assert.deepEqual(
    seen.changes.map(({ direction, detail }) => [direction, detail]),
    [['down', '13 → 14']]
  )
  assert.equal((await second.readSettings())[FONT], 13)
  await second.sync()
  assert.deepEqual(await second.readSettings(), { [FONT]: 14, [BLINK]: true })

  await second.writeSettings({ [FONT]: 14 })
  await second.sync()
  assert.deepEqual(
    (await first.check()).changes.map(({ label, detail }) => [label, detail]),
    [['Terminal cursor blink', 'on → default']]
  )
  await first.sync()
  assert.deepEqual(await first.readSettings(), { [FONT]: 14 })
  assert.deepEqual((await second.check()).changes, [])
})

test('a conflict is skipped on both sides while the rest syncs', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  await first.writeSettings({ [FONT]: 14, [BLINK]: false })
  await first.sync()
  await second.writeSettings({ [FONT]: 20, [BLINK]: true })

  const state = await second.sync()
  assert.deepEqual(await second.readSettings(), { [FONT]: 20, [BLINK]: false })
  const skip = findSkip({ skips: state.skips, reason: 'conflict' })
  assert.deepEqual([skip.label, skip.here, skip.repo], ['Terminal font size', '20', '14'])
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 14)
})

test('an unticked change stays as it is and is offered again', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13, [BLINK]: true } })
  await first.writeSettings({ [FONT]: 14, [BLINK]: false })
  await first.sync(({ label }) => label === 'Terminal font size')
  assert.deepEqual(JSON.parse(await world.readRepoFile('settings.json')), { [FONT]: 14, [BLINK]: true })
  assert.deepEqual(
    (await first.check()).changes.map(({ label }) => label),
    ['Terminal cursor blink']
  )
  assert.deepEqual(
    (await second.check()).changes.map(({ label }) => label),
    ['Terminal font size']
  )
})

test('a part that is off is untouched both ways, and the choice stays on its computer', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13 } })
  const off = await first.worker.request('selection.set', { part: 'settings', isOn: false })
  assert(off.status === 'ready')
  assert.equal(off.parts.find(({ id }) => id === 'settings')?.isOn, false)
  await first.writeSettings({ [FONT]: 30 })
  await second.writeSettings({ [FONT]: 16 })
  await second.sync()

  const state = await first.sync()
  assert.deepEqual([state.changes, state.skips], [[], []])
  assert.deepEqual(await first.readSettings(), { [FONT]: 30 })
  assert.equal(JSON.parse(await world.readRepoFile('settings.json'))[FONT], 16)
  await assert.rejects(first.worker.request('selection.set', JSON.parse('{"part":"nope","isOn":true}')))
})

test('missing shortcuts are normal, and never read as deleted', async () => {
  const [first, second] = await connectTwo({ world, settings: { [FONT]: 13 } })
  await first.write({
    path: '.orca/keybindings.json',
    text: JSON.stringify({
      version: 1,
      keybindings: { 'tab.close': ['Mod+W'] },
      platforms: { darwin: { 'tab.newChat': 'Mod+J' }, linux: {}, win32: {} },
      migrations: { legacySettings: 'done' }
    })
  })
  await first.sync()

  const state = await second.check()
  assert.deepEqual(
    state.changes.map(({ direction, label, detail }) => [direction, label, detail]),
    [
      ['down', 'Tab close', 'default → Mod+W, after restart'],
      ['down', 'Tab new chat (macOS)', 'default → Mod+J, after restart']
    ]
  )
  assert.equal(state.parts.find(({ id }) => id === 'shortcuts')?.count, 0)
  await second.sync()
  assert.deepEqual(JSON.parse(await second.read('.orca/keybindings.json')), {
    version: 1,
    keybindings: { 'tab.close': ['Mod+W'] },
    platforms: { darwin: { 'tab.newChat': ['Mod+J'] }, linux: {}, win32: {} }
  })
  assert.deepEqual((await first.check()).changes, [])
})
