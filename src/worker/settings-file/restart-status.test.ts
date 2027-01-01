import { rm } from 'node:fs/promises'

import { assert, test } from 'orca/testing'

import type { SyncContext } from '../part'
import { probeSettingsFile, readSettingsFileState, setSettingsFile } from './index'
import { SETTINGS, createSetup, reactOnce, renameBack } from './settings-file.test-fixture'

test('turn off: a probe that answers off clears the hint without a restart', async () => {
  const setup = await createSetup()
  await setSettingsFile({ context: setup.context, isOn: false })
  const state = await probeSettingsFile(setup.context)
  assert.deepEqual([state.status, state.shouldRestart], ['off', false])
})

test('after a restart the status follows what was chosen, without writing, until a probe answers', async () => {
  const setup = await createSetup()
  const restarted: SyncContext = { ...setup.context, hostId: 'host-2' }
  const later: SyncContext = { ...setup.context, hostId: 'host-3' }
  const readStatus = async (context: SyncContext) => (await readSettingsFileState(context)).status

  await setSettingsFile({ context: setup.context, isOn: true })
  assert.equal(await readStatus(setup.context), 'unknown')
  const saved = structuredClone([...setup.saved])
  assert.equal(await readStatus(restarted), 'on')
  assert.deepEqual([...setup.saved], saved)
  assert.equal(await setup.read(), SETTINGS)

  assert.equal((await probeSettingsFile(restarted)).status, 'off')
  assert.equal(await readStatus(restarted), 'off')
  assert.equal(await readStatus(later), 'off', 'a measured result stays')

  const reaction = reactOnce({ path: setup.path, edit: renameBack })
  assert.equal((await probeSettingsFile(restarted)).status, 'on')
  await reaction
  await setSettingsFile({ context: restarted, isOn: false })
  assert.equal(await readStatus(restarted), 'on')
  assert.equal(await readStatus(later), 'unknown')
})

test('after a restart a probe without an answer keeps the assumed on', async () => {
  const setup = await createSetup({ settings: '{}' })
  const restarted: SyncContext = { ...setup.context, hostId: 'host-2' }
  await setSettingsFile({ context: setup.context, isOn: true })
  assert.equal((await readSettingsFileState(restarted)).status, 'on')
  assert.equal((await probeSettingsFile(restarted)).status, 'on')
  assert.equal((await readSettingsFileState(restarted)).status, 'on')
})

test('after a restart without our login file nothing is assumed', async () => {
  const setup = await createSetup()
  await setSettingsFile({ context: setup.context, isOn: true })
  await rm(setup.loginFile)
  assert.equal((await readSettingsFileState({ ...setup.context, hostId: 'host-2' })).status, 'unknown')
})
