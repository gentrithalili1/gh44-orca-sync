import { afterEach, assert, beforeEach, test } from 'orca/testing'

import { createWorld, type World } from './testing'

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

test('while Orca does not use the settings file nothing from it is uploaded', async () => {
  const computer = await world.addComputer({ settings: { 'terminal.fontSize': 14 }, isSettingsFileOn: false })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  const state = await computer.worker.request('settingsFile.check')
  assert(state.status === 'ready')
  assert.equal(state.settingsFile.status, 'off')
  assert.deepEqual(state.changes, [])

  await world.commitToRepo({
    files: [{ path: 'settings.json', text: JSON.stringify({ 'terminal.fontSize': 15 }) }]
  })
  const checked = await computer.check()
  assert.deepEqual(
    checked.changes.map(({ direction, detail }) => [direction, detail]),
    [['down', '14 → 15']]
  )
})

test('the settings file switch answers with its new state', async () => {
  const computer = await world.addComputer({ settings: { 'terminal.fontSize': 14 } })
  await computer.worker.request('repo.create', { name: 'gh44-orca-data' })
  if (process.platform !== 'darwin') {
    await assert.rejects(computer.worker.request('settingsFile.set', { isOn: true }), /not_supported: /)
    return
  }
  const on = await computer.worker.request('settingsFile.set', { isOn: true })
  assert(on.status === 'ready')
  assert.deepEqual([on.settingsFile.isManaged, on.settingsFile.shouldRestart], [true, true])
  const off = await computer.worker.request('settingsFile.set', { isOn: false })
  assert(off.status === 'ready' && !off.settingsFile.isManaged)
})
