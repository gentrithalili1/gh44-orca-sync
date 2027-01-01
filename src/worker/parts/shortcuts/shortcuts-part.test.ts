import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import type { SyncContext } from '../../part'
import { shortcutsPart } from './index'

async function createHome(document?: unknown): Promise<{ context: SyncContext; path: string }> {
  const home = await mkdtemp(join(tmpdir(), 'gh44-shortcuts-'))
  const path = join(home, '.orca', 'keybindings.json')
  await mkdir(join(home, '.orca'))
  if (document !== undefined) await writeFile(path, JSON.stringify(document))
  const context: SyncContext = {
    home,
    platform: 'darwin',
    hostId: 'one',
    run: async () => assert.fail('no program is needed'),
    store: { get: async () => null, set: async () => undefined },
    log: () => undefined
  }
  return { context, path }
}

test('one item per action and system, with every way to write "none"', async () => {
  const { context } = await createHome({
    version: 1,
    keybindings: { 'tab.close': 'Mod+W', 'tab.next': null, 'bad action': 'x' },
    platforms: { darwin: { 'tab.close': ['F1', 'F2'] }, win32: { 'tab.close': false } }
  })
  const { items, access } = await shortcutsPart.readLocal(context)
  assert.equal(access, 'full')
  assert.deepEqual(
    items.map(({ key, label, content }) => [key, label, content]),
    [
      ['common:tab.close', 'Tab close', '["Mod+W"]'],
      ['common:tab.next', 'Tab next', '[]'],
      ['darwin:tab.close', 'Tab close (macOS)', '["F1","F2"]'],
      ['win32:tab.close', 'Tab close (Windows)', '[]']
    ]
  )
})

test('no file means no items, and a mistake is a problem', async () => {
  const missing = await shortcutsPart.readLocal((await createHome()).context)
  assert.deepEqual(missing, { items: [], groups: [], access: 'downloadOnly' })
  for (const document of [
    [],
    { keybindings: [] },
    { platforms: { darwin: 1 } },
    { keybindings: { 'tab.close': 5 } }
  ]) {
    const { problem, items } = await shortcutsPart.readLocal((await createHome(document)).context)
    assert.match(problem ?? '', /keybindings\.json has a mistake/)
    assert.deepEqual(items, [])
  }
})

test('writes the first file layout in the new one and keeps what it does not know', async () => {
  const { context, path } = await createHome({
    'tab.close': 'F1',
    'tab.next': 'F2',
    migrations: { legacySettings: 'done' },
    platforms: { freebsd: { x: 'F9' } }
  })
  const outcomes = await shortcutsPart.apply({
    context,
    inputs: [
      {
        key: 'common:tab.close',
        item: null,
        expected: { content: '["F1"]', encoding: 'utf8' }
      },
      {
        key: 'linux:tab.next',
        item: { key: 'linux:tab.next', label: '', content: '["F3"]', encoding: 'utf8' },
        expected: null
      },
      {
        key: 'other:tab.next',
        item: { key: 'other:tab.next', label: '', content: '["F3"]', encoding: 'utf8' },
        expected: null
      }
    ]
  })
  assert.deepEqual(
    outcomes.map(({ status }) => status),
    ['applied', 'applied', 'failed']
  )
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
    migrations: { legacySettings: 'done' },
    platforms: { freebsd: { x: 'F9' }, darwin: {}, linux: { 'tab.next': ['F3'] }, win32: {} },
    version: 1,
    keybindings: { 'tab.next': 'F2' }
  })
})

test('takes only shortcuts from the repo', () => {
  const isKnown = (key: string): boolean | undefined =>
    shortcutsPart.isKnownRepoItem?.({ key, content: '["F1"]' })
  assert.deepEqual(
    ['common:tab.close', 'tab.close', 'common:a b', 'x:tab.close', 'common:a:b'].map(isKnown),
    [true, false, false, false, false]
  )
  assert.equal(shortcutsPart.isKnownRepoItem?.({ key: 'common:tab.close', content: '{"a":1}' }), false)
})

test('writes only the shortcuts that are still what was compared', async () => {
  const { context, path } = await createHome({
    version: 1,
    keybindings: { 'tab.close': 'F5', 'tab.next': 'F2' }
  })
  const toValue = (content: string) => ({ content, encoding: 'utf8' }) as const
  const toItem = (key: string) => ({ key, label: '', ...toValue('["F9"]') })
  const outcomes = await shortcutsPart.apply({
    context,
    inputs: [
      { key: 'common:tab.close', item: toItem('common:tab.close'), expected: toValue('["F1"]') },
      { key: 'common:tab.next', item: toItem('common:tab.next'), expected: toValue('["F2"]') },
      { key: 'darwin:tab.next', item: toItem('darwin:tab.next'), expected: toValue('["F2"]') }
    ]
  })
  const message = 'It changed on this computer meanwhile. Check again.'
  assert.deepEqual(outcomes, [
    { key: 'common:tab.close', status: 'failed', message },
    { key: 'common:tab.next', status: 'applied' },
    { key: 'darwin:tab.next', status: 'failed', message }
  ])
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).keybindings, {
    'tab.close': 'F5',
    'tab.next': ['F9']
  })
})
