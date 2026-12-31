import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import type { ApplyInput, SyncContext } from '../../part'
import { settingsPart } from './index'

const FONT = 'terminal.fontSize'
const BLINK = 'terminal.cursorBlink'
const LIGATURES = 'terminal.ligatures'
const CHANGED = 'It changed on this computer meanwhile. Check again.'

async function createSetup(settings: string | null) {
  const home = await mkdtemp(join(tmpdir(), 'gh44-settings-part-'))
  const path = join(home, '.orca', 'settings.json')
  await mkdir(join(home, '.orca'))
  if (settings !== null) await writeFile(path, settings)
  const context: SyncContext = {
    home,
    platform: 'darwin',
    hostId: 'host-1',
    run: () => Promise.reject(new Error('Nothing to run')),
    store: { get: async () => undefined, set: async () => {} },
    log: () => {}
  }
  return { context, read: () => readFile(path, 'utf8') }
}

/** `undefined` means the setting is not there. */
function input({ key, from, to }: { key: string; from: unknown; to: unknown }): ApplyInput {
  const encoding = 'utf8'
  return {
    key,
    item: to === undefined ? null : { key, label: key, content: JSON.stringify(to), encoding },
    expected: from === undefined ? null : { content: JSON.stringify(from), encoding }
  }
}

test('applies only settings that still hold what was shown', async () => {
  const setup = await createSetup(`{\n  "${FONT}": 14, // mine\n  "${BLINK}": true\n}\n`)
  const outcomes = await settingsPart.apply({
    context: setup.context,
    inputs: [
      input({ key: FONT, from: 13, to: 16 }),
      input({ key: BLINK, from: true, to: false }),
      input({ key: LIGATURES, from: undefined, to: 'on' })
    ]
  })
  assert.deepEqual(outcomes, [
    { key: FONT, status: 'failed', message: CHANGED },
    { key: BLINK, status: 'applied' },
    { key: LIGATURES, status: 'applied' }
  ])
  assert.equal(
    await setup.read(),
    `{\n  "${FONT}": 14, // mine\n  "${BLINK}": false,\n  "${LIGATURES}": "on"\n}\n`
  )
})

test('does not add over, or remove, a setting that changed meanwhile', async () => {
  const text = `{ "${FONT}": 14 }`
  const setup = await createSetup(text)
  const cases = [
    input({ key: FONT, from: undefined, to: 16 }),
    input({ key: FONT, from: 13, to: undefined }),
    input({ key: BLINK, from: true, to: false })
  ]
  for (const item of cases) {
    const [outcome] = await settingsPart.apply({ context: setup.context, inputs: [item] })
    assert.deepEqual(outcome, { key: item.key, status: 'failed', message: CHANGED })
  }
  assert.equal(await setup.read(), text)
})

test('creates the file when it is still missing', async () => {
  const setup = await createSetup(null)
  const [outcome] = await settingsPart.apply({
    context: setup.context,
    inputs: [input({ key: FONT, from: undefined, to: 16 })]
  })
  assert.equal(outcome?.status, 'applied')
  assert.deepEqual(JSON.parse(await setup.read()), { [FONT]: 16 })
})
