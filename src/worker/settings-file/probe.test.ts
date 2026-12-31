import { chmod, lstat, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { assert, test } from 'orca/testing'

import { probeSettingsFile, readSettingsFileState } from './index'
import { runProbe } from './probe'
import { SETTINGS, FAST, createSetup, reactOnce, renameBack, exists } from './settings-file.test-fixture'

test('probe: on when Orca renames the key back, values and comments kept', async () => {
  const setup = await createSetup()
  const reaction = reactOnce({ path: setup.path, edit: renameBack })
  const state = await probeSettingsFile(setup.context)
  assert.equal(await reaction, SETTINGS.replace('terminal.fontSize', 'terminalFontSize'))
  assert.equal(state.status, 'on')
  assert.equal(await setup.read(), SETTINGS)
  assert.equal((await readSettingsFileState(setup.context)).status, 'on')
})

test('probe: off puts the original bytes and mode back', async () => {
  const setup = await createSetup()
  await chmod(setup.path, 0o600)
  assert.equal(await runProbe({ context: setup.context, ...FAST }), 'off')
  assert.equal(await setup.read(), SETTINGS)
  assert.equal((await stat(setup.path)).mode & 0o777, 0o600)
  assert.deepEqual(await readdir(join(setup.home, '.orca')), ['settings.json'])
})

test('probe: an edit made meanwhile is kept and only the key is renamed back', async () => {
  const setup = await createSetup()
  const edit = (text: string): string => text.replace('"editor.fontSize": 13', '"editor.fontSize": 20')
  const reaction = reactOnce({ path: setup.path, edit })
  assert.equal(await runProbe({ context: setup.context, ...FAST }), 'off')
  await reaction
  assert.equal(await setup.read(), edit(SETTINGS))
})

test('probe: a half-typed file only gets its key back', async () => {
  const setup = await createSetup()
  const edit = (text: string): string => text.replace('13,\n}', '13, "x')
  const reaction = reactOnce({ path: setup.path, edit })
  assert.equal(await runProbe({ context: setup.context, ...FAST }), 'unknown')
  await reaction
  assert.equal(await setup.read(), edit(SETTINGS))
})

test('probe: a file deleted meanwhile stays deleted', async () => {
  const setup = await createSetup()
  const probe = runProbe({ context: setup.context, ...FAST })
  await delay(100)
  await rm(setup.path)
  assert.equal(await probe, 'unknown')
  assert.equal(await exists(setup.path), false)
})

test('probe: writes through a symlink', async () => {
  const setup = await createSetup({ settings: null })
  const target = join(setup.home, 'dotfiles.json')
  await writeFile(target, SETTINGS)
  await symlink(target, setup.path)
  const probe = runProbe({ context: setup.context, ...FAST })
  await delay(100)
  assert((await readFile(target, 'utf8')).includes('terminalFontSize'))
  assert.equal(await probe, 'off')
  assert.equal((await lstat(setup.path)).isSymbolicLink(), true)
  assert.equal(await readFile(target, 'utf8'), SETTINGS)
})

test('probe: unknown and untouched without a usable key', async () => {
  const cases = [
    null,
    '',
    '{}',
    '{ broken',
    '{"terminal.fontSize": 1, "terminal.fontSize": 2}',
    '{"terminal.fontSize": 1, "terminalFontSize": 2}',
    // Different words or an inverted value under the old name.
    '{"agents.defaultAgent": "claude", "tab.switchOrder": "recent", "confirm.deleteChat": true, "mine": 1}'
  ]
  for (const settings of cases) {
    const setup = await createSetup({ settings })
    assert.equal((await probeSettingsFile(setup.context)).status, 'unknown')
    assert.equal(await exists(setup.path), settings !== null)
    if (settings !== null) assert.equal(await setup.read(), settings)
  }
})

test('probe: leaves a read-only file alone', async () => {
  const setup = await createSetup()
  await chmod(setup.path, 0o444)
  assert.equal(await runProbe({ context: setup.context, ...FAST }), 'unknown')
  assert.equal(await setup.read(), SETTINGS)
})

test('probe: repairs a key left renamed by an interrupted probe', async () => {
  const setup = await createSetup()
  const probe = runProbe({ context: setup.context, ...FAST })
  await delay(100)
  const interrupted = { file: await setup.read(), saved: new Map(setup.saved) }
  await probe
  await writeFile(setup.path, interrupted.file)
  for (const [key, value] of interrupted.saved) setup.saved.set(key, value)
  await runProbe({ context: setup.context, ...FAST })
  assert.equal(await setup.read(), SETTINGS)
})
