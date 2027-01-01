import { assert, test } from 'orca/testing'

import type { SyncContext } from '../part'
import { probeSettingsFile, readSettingsFileState, setSettingsFile } from './index'
import { createSetup, reactOnce, renameBack } from './settings-file.test-fixture'

test('turn off: the restart hint stays until Orca restarts, even when Orca keeps using the file', async () => {
  const setup = await createSetup()
  const restarted: SyncContext = { ...setup.context, hostId: 'host-2' }
  const probeOn = async (context: SyncContext) => {
    const reaction = reactOnce({ path: setup.path, edit: renameBack })
    const { status, shouldRestart } = await probeSettingsFile(context)
    await reaction
    return { status, shouldRestart }
  }
  await setSettingsFile({ context: setup.context, isOn: false })
  assert.deepEqual(await probeOn(setup.context), { status: 'on', shouldRestart: true })
  assert.equal((await readSettingsFileState(setup.context)).shouldRestart, true)

  const saved = structuredClone([...setup.saved])
  assert.equal((await readSettingsFileState(restarted)).shouldRestart, false)
  assert.deepEqual([...setup.saved], saved, 'reading saves nothing')
  assert.deepEqual(await probeOn(restarted), { status: 'on', shouldRestart: false })
  assert.equal(
    (await readSettingsFileState(setup.context)).shouldRestart,
    false,
    'a reused id brings no hint back'
  )
})

test('turn on: the restart hint stays until Orca restarts, even when Orca does not use the file', async () => {
  const setup = await createSetup()
  const restarted: SyncContext = { ...setup.context, hostId: 'host-2' }
  await setSettingsFile({ context: setup.context, isOn: true })
  const before = await probeSettingsFile(setup.context)
  assert.deepEqual([before.status, before.shouldRestart], ['off', true])
  assert.equal((await readSettingsFileState(setup.context)).shouldRestart, true)
  assert.equal((await readSettingsFileState(restarted)).shouldRestart, false)
  const after = await probeSettingsFile(restarted)
  assert.deepEqual([after.status, after.shouldRestart], ['off', false])
})
