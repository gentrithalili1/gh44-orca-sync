import { chmod, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import type { SyncContext } from '../part'
import { probeSettingsFile, readSettingsFileState, setSettingsFile } from './index'
import {
  SETTINGS,
  RAW_OUTPUT,
  createSetup,
  reactOnce,
  startsWith,
  renameBack,
  exists
} from './settings-file.test-fixture'

test('reading the state writes nothing', async () => {
  const setup = await createSetup()
  const state = await readSettingsFileState(setup.context)
  assert.deepEqual(state, {
    status: 'unknown',
    control: 'button',
    isManaged: false,
    shouldRestart: false,
    steps: []
  })
  assert.equal(await setup.read(), SETTINGS)
  assert.deepEqual(await readdir(setup.home), ['.orca'])
  assert.deepEqual(setup.calls, [])
  assert.equal(setup.saved.size, 0)
})

test('login file: on writes it, sets the variable and asks for a restart', async () => {
  const setup = await createSetup()
  const state = await setSettingsFile({ context: setup.context, isOn: true })
  assert.equal(state.isManaged, true)
  assert.equal(state.shouldRestart, true)
  assert.equal(setup.variable(), '1')
  const plist = await readFile(setup.loginFile, 'utf8')
  for (const part of [
    '/bin/launchctl',
    'setenv',
    'ORCA_SETTINGS_FILE',
    '<string>1</string>',
    '<key>RunAtLoad</key>'
  ]) {
    assert(plist.includes(part), part)
  }
  const reaction = reactOnce({ path: setup.path, edit: renameBack })
  const probed = await probeSettingsFile(setup.context)
  await reaction
  assert.equal(probed.status, 'on')
  assert.equal(probed.shouldRestart, false)
})

test('login file: off removes only ours and unsets the variable', async () => {
  const setup = await createSetup()
  await setSettingsFile({ context: setup.context, isOn: true })
  await writeFile(join(setup.agents, 'com.acme.other.plist'), '<plist>unrelated</plist>')
  const state = await setSettingsFile({ context: setup.context, isOn: false })
  assert.equal(state.isManaged, false)
  assert.equal(state.shouldRestart, true)
  assert.equal(setup.variable(), '')
  assert.deepEqual(await readdir(setup.agents), ['com.acme.other.plist'])
})

test("login file: someone else's file and variable stay", async () => {
  const setup = await createSetup()
  await mkdir(setup.agents, { recursive: true })
  const other = join(setup.agents, 'com.acme.orca.plist')
  await writeFile(other, '<string>ORCA_SETTINGS_FILE</string>')
  assert.equal((await readSettingsFileState(setup.context)).isManaged, false)
  await setSettingsFile({ context: setup.context, isOn: true })
  await setSettingsFile({ context: setup.context, isOn: false })
  assert.equal(await readFile(other, 'utf8'), '<string>ORCA_SETTINGS_FILE</string>')
  assert.equal(await exists(setup.loginFile), false)
  assert.equal(setup.variable(), '1')
})

test('login file: a different file or link under our name is never replaced or removed', async () => {
  for (const kind of ['file', 'link']) {
    const setup = await createSetup()
    await mkdir(setup.agents, { recursive: true })
    const own = join(setup.home, 'own.plist')
    await writeFile(own, 'mine')
    if (kind === 'file') await writeFile(setup.loginFile, 'mine')
    else await symlink(own, setup.loginFile)
    assert.equal((await readSettingsFileState(setup.context)).isManaged, false)
    await assert.rejects(
      () => setSettingsFile({ context: setup.context, isOn: true }),
      startsWith('settings_file_failed: ')
    )
    await setSettingsFile({ context: setup.context, isOn: false })
    assert.equal(await readFile(setup.loginFile, 'utf8'), 'mine')
  }
})

test('login file: a failed turn on is undone', async () => {
  const setup = await createSetup({
    run: ({ args }) =>
      args[0] === 'setenv' ? { code: 1, stderr: RAW_OUTPUT, stdout: RAW_OUTPUT } : undefined
  })
  await assert.rejects(
    () => setSettingsFile({ context: setup.context, isOn: true }),
    startsWith('settings_file_failed: ')
  )
  assert.equal(await exists(setup.loginFile), false)
  assert.equal((await readSettingsFileState(setup.context)).shouldRestart, false)
})

test('login file: a failed turn off is undone', async () => {
  let isFailing = false
  const setup = await createSetup({
    run: ({ args }) =>
      isFailing && args[0] === 'unsetenv' ? { code: 1, stderr: RAW_OUTPUT, stdout: RAW_OUTPUT } : undefined
  })
  await setSettingsFile({ context: setup.context, isOn: true })
  isFailing = true
  await assert.rejects(
    () => setSettingsFile({ context: setup.context, isOn: false }),
    startsWith('settings_file_failed: ')
  )
  assert.equal((await readSettingsFileState(setup.context)).isManaged, true)
  assert.equal(setup.variable(), '1')
})

test('login file: both steps are undone when the result cannot be saved', async () => {
  const setup = await createSetup()
  const context: SyncContext = {
    ...setup.context,
    store: { ...setup.context.store, set: () => Promise.reject(new Error('disk full')) }
  }
  await assert.rejects(() => setSettingsFile({ context, isOn: true }), startsWith('settings_file_failed: '))
  assert.equal(await exists(setup.loginFile), false)
  assert.equal(setup.variable(), '')
})

test('Windows and Linux get steps and no button', async () => {
  const systems = [
    { platform: 'win32' as const, text: 'setx ORCA_SETTINGS_FILE 1' },
    { platform: 'linux' as const, text: '~/.config/environment.d/' }
  ]
  for (const { platform, text } of systems) {
    const setup = await createSetup({ platform })
    const state = await readSettingsFileState(setup.context)
    assert.equal(state.control, 'manual')
    assert(state.steps.join('\n').includes(text))
    await assert.rejects(
      () => setSettingsFile({ context: setup.context, isOn: true }),
      startsWith('not_supported: ')
    )
    assert.deepEqual(setup.calls, [])
  }
})

test('login file: a folder that cannot be written gives a clear error', async () => {
  const setup = await createSetup()
  await mkdir(setup.agents, { recursive: true })
  await chmod(setup.agents, 0o500)
  await assert.rejects(
    () => setSettingsFile({ context: setup.context, isOn: true }),
    startsWith('settings_file_failed: ')
  )
  assert.deepEqual(setup.calls, [])
})

test('turn off leaves the variable as it was before turn on', async () => {
  for (const value of ['1', '0']) {
    const setup = await createSetup()
    await setup.context.run({ program: 'launchctl', args: ['setenv', 'ORCA_SETTINGS_FILE', value] })
    await setSettingsFile({ context: setup.context, isOn: true })
    await setSettingsFile({ context: setup.context, isOn: true })
    assert.equal(setup.variable(), '1')
    await setSettingsFile({ context: setup.context, isOn: false })
    assert.equal(setup.variable(), value)
  }
  const setup = await createSetup()
  await setSettingsFile({ context: setup.context, isOn: true })
  await setSettingsFile({ context: setup.context, isOn: true })
  await setSettingsFile({ context: setup.context, isOn: false })
  assert.equal(setup.variable(), '', 'a second turn on does not take our own value for the earlier one')
})
