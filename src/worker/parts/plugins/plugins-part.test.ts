import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import type { ApplyOutcome, RunParams, RunResult, SyncContext, SyncItem } from '../../part'
import { pluginsPart } from './index'

const COMMUNITY_URL = 'https://github.com/stablyai/orca-community-plugins.git'
const OFFICIAL_URL = 'https://github.com/stablyai/orca-plugins.git'
const LOCAL_NOTE = "Local folder, can't be reinstalled elsewhere"

type Reply = Partial<RunResult>

async function createSetup(reply: (params: RunParams) => Reply) {
  const home = await mkdtemp(join(tmpdir(), 'gh44-plugins-'))
  const calls: RunParams[] = []
  const logs: string[] = []
  const context: SyncContext = {
    home,
    platform: 'darwin',
    hostId: 'host-1',
    run: async (params) => {
      calls.push(params)
      return { code: 0, stdout: '', stderr: '', ...reply(params) }
    },
    store: { get: async () => undefined, set: async () => {} },
    log: (message) => logs.push(message)
  }
  return { context, calls, logs, home }
}

function listEntry(entry: Record<string, unknown>): Record<string, unknown> {
  return {
    version: '1.0.0',
    status: 'idle',
    isDev: false,
    bundled: false,
    execution: 'data',
    ...entry
  }
}

function marketplace(url: string): Record<string, unknown> {
  return {
    kind: 'marketplace',
    reference: 'https://github.com/acme/mirror.git',
    url: 'https://github.com/acme/mirror.git',
    marketplace: { reference: url, ref: 'main', resolvedCommit: 'a'.repeat(40) }
  }
}

const listReply = (plugins: unknown[]): Reply => ({
  stdout: JSON.stringify({ ok: true, result: { plugins } })
})
const errorReply = (params: { code: string; message?: string; exit?: number; data?: unknown }): Reply => ({
  code: params.exit ?? 1,
  stdout: JSON.stringify({
    ok: false,
    error: { code: params.code, message: params.message ?? 'Failed.', data: params.data }
  })
})
const installedReply = (pluginKey: string): Reply => ({
  stdout: JSON.stringify({ ok: true, result: { pluginKey, approval: 'content-only' } })
})

function repoItem(params: { key?: string; source: unknown; hasCode?: boolean; name?: string }): SyncItem {
  const key = params.key ?? 'acme.calendar'
  const { source, hasCode = false, name = 'Calendar' } = params
  return {
    key,
    label: name,
    content: JSON.stringify({ name, hasCode, source }),
    encoding: 'utf8'
  }
}

const catalogItem = (params: { catalog?: string; id?: string; key?: string; hasCode?: boolean }) =>
  repoItem({
    key: params.key,
    hasCode: params.hasCode,
    source: {
      kind: 'catalog',
      id: params.id ?? params.key ?? 'acme.calendar',
      catalog: params.catalog ?? 'official'
    }
  })

async function applyOne(params: { item: SyncItem; reply?: Reply }) {
  const setup = await createSetup(() => params.reply ?? installedReply(params.item.key))
  const outcomes = await pluginsPart.apply({
    context: setup.context,
    inputs: [{ key: params.item.key, item: params.item, expected: null }]
  })
  assert.equal(outcomes.length, 1)
  const [outcome] = outcomes
  assert(outcome)
  return { ...setup, outcome }
}

function failure(outcome: ApplyOutcome): string {
  assert(outcome.status === 'failed', `expected failed, got ${outcome.status}`)
  return outcome.message
}

test('reads every kind of source and skips bundled plugins and this plugin', async () => {
  const { context, calls } = await createSetup(() =>
    listReply([
      listEntry({
        pluginKey: 'stablyai.orca-basics',
        name: 'Basics',
        bundled: true,
        source: { kind: 'bundled' }
      }),
      listEntry({ pluginKey: 'someone.gh44-orca-sync', name: 'gh44 Orca Sync', isDev: true }),
      listEntry({ pluginKey: 'acme.icons', name: 'Icons', source: marketplace(OFFICIAL_URL) }),
      listEntry({
        pluginKey: 'acme.calendar',
        name: 'Calendar',
        execution: 'trusted-worker',
        status: 'disabled',
        source: marketplace(COMMUNITY_URL)
      }),
      listEntry({
        pluginKey: 'acme.notes',
        name: 'Notes',
        source: marketplace('https://git.acme.test/catalog.git')
      }),
      listEntry({
        pluginKey: 'acme.git-one',
        name: 'Git one',
        source: { kind: 'git', reference: 'x', url: 'git@github.com:acme/one.git' }
      }),
      listEntry({ pluginKey: 'acme.dev', name: 'Dev', isDev: true, execution: 'sandboxed-ui' }),
      listEntry({
        pluginKey: 'acme.folder',
        name: 'Folder',
        source: { kind: 'local-path', reference: '/Users/someone/private/folder' }
      })
    ])
  )
  const read = await pluginsPart.readLocal(context)
  assert.deepEqual(calls[0]?.args, ['plugin', 'list', '--json'])
  assert.equal(read.access, 'full')
  assert.equal(read.problem, undefined)
  assert.deepEqual(
    read.items.map((item) => [item.key, item.group, JSON.parse(item.content)]),
    [
      [
        'acme.icons',
        'acme.icons',
        {
          name: 'Icons',
          hasCode: false,
          source: { kind: 'catalog', id: 'acme.icons', catalog: 'official' }
        }
      ],
      [
        'acme.calendar',
        'acme.calendar',
        {
          name: 'Calendar',
          hasCode: true,
          source: { kind: 'catalog', id: 'acme.calendar', catalog: 'community' }
        }
      ],
      [
        'acme.notes',
        'acme.notes',
        {
          name: 'Notes',
          hasCode: false,
          source: {
            kind: 'catalog',
            id: 'acme.notes',
            catalog: 'https://git.acme.test/catalog.git'
          }
        }
      ],
      [
        'acme.git-one',
        'acme.git-one',
        {
          name: 'Git one',
          hasCode: false,
          source: { kind: 'git', url: 'git@github.com:acme/one.git' }
        }
      ],
      ['acme.dev', 'acme.dev', { name: 'Dev', hasCode: true, source: { kind: 'local' } }],
      ['acme.folder', 'acme.folder', { name: 'Folder', hasCode: false, source: { kind: 'local' } }]
    ]
  )
  assert.equal(JSON.stringify(read).includes('/Users/'), false)
  assert.equal(JSON.stringify(read).includes('1.0.0'), false)
  assert.equal(read.groups.find((group) => group.id === 'acme.folder')?.note, LOCAL_NOTE)
  assert.equal(read.groups.find((group) => group.id === 'acme.icons')?.note, undefined)
})

test('keeps a tracked branch of a Git plugin and leaves out versions and commits', async () => {
  const names = ['branch', 'version', 'commit']
  const refs = ['next', 'v1.2.0', 'b'.repeat(40)]
  const { context, home } = await createSetup(() =>
    listReply(
      names.map((name) =>
        listEntry({
          pluginKey: `acme.${name}`,
          name,
          source: { kind: 'git', url: `https://github.com/acme/${name}` }
        })
      )
    )
  )
  const folder = join(home, 'Library', 'Application Support', 'orca', 'plugins')
  await mkdir(folder, { recursive: true })
  const plugins = Object.fromEntries(
    names.map((name, index) => [
      `acme.${name}`,
      { source: { kind: 'git', url: `https://github.com/acme/${name}`, ref: refs[index] } }
    ])
  )
  await writeFile(join(folder, 'plugins.lock.json'), JSON.stringify({ version: 1, plugins }))
  const { items } = await pluginsPart.readLocal(context)
  assert.deepEqual(
    items.map((item) => JSON.parse(item.content).source.ref),
    ['next', undefined, undefined]
  )
})

test('says when the terminal theme needs a local plugin', async () => {
  const { context, home } = await createSetup(() =>
    listReply([
      listEntry({ pluginKey: 'acme.theme', name: 'Theme', isDev: true }),
      listEntry({ pluginKey: 'acme.theme-two', name: 'Theme two', isDev: true })
    ])
  )
  await mkdir(join(home, '.orca'))
  await writeFile(
    join(home, '.orca', 'settings.json'),
    '{\n  // mine\n  "terminal.darkTheme": "plugin:acme.theme/dark",\n}\n'
  )
  const { groups } = await pluginsPart.readLocal(context)
  assert.deepEqual(
    groups.map(({ note, warning }) => ({ note, warning })),
    [
      {
        note: LOCAL_NOTE,
        warning: 'The terminal theme needs this plugin. Add its folder on your other computers too.'
      },
      { note: LOCAL_NOTE, warning: undefined }
    ]
  )
})

test('never reads a failed or partly unreadable list as removed plugins', async () => {
  const replies: Reply[] = [
    errorReply({ code: 'runtime_unavailable' }),
    { stdout: 'not json' },
    { stdout: '{"ok":true,"result":{}}' },
    listReply([
      listEntry({
        pluginKey: 'invalid-development-plugin-1',
        name: 'x',
        status: 'invalid',
        isDev: true
      })
    ])
  ]
  for (const reply of replies) {
    const { context } = await createSetup(() => reply)
    const read = await pluginsPart.readLocal(context)
    assert.equal(read.access, 'downloadOnly')
    assert.equal(read.problem, 'Plugins cannot be read. Open Orca, then check again.')
    assert.deepEqual(read.items, [])
  }
})

test('installs from a catalog and from Git without ever approving', async () => {
  const catalog = await applyOne({ item: catalogItem({ catalog: 'community' }) })
  assert.equal(catalog.outcome.status, 'applied')
  assert.equal(catalog.calls[0]?.program, 'orca')
  assert.deepEqual(catalog.calls[0]?.args, [
    'plugin',
    'install',
    'acme.calendar',
    '--catalog',
    'community',
    '--json'
  ])

  const url = 'ssh://git@github.com/acme/calendar.git'
  const git = await applyOne({ item: repoItem({ source: { kind: 'git', url, ref: 'next' } }) })
  assert.equal(git.outcome.status, 'applied')
  assert.deepEqual(git.calls[0]?.args, ['plugin', 'install', url, '--ref', 'next', '--json'])

  for (const { args } of [...catalog.calls, ...git.calls]) {
    assert.equal(
      args.some((arg) => arg.includes('approve')),
      false
    )
  }
})

test('leaves the approval to the person', async () => {
  const reply = errorReply({
    code: 'approval_required',
    exit: 3,
    data: { pluginKey: 'acme.calendar', approveFlag: '--approve ap1-123' }
  })
  const catalog = await applyOne({
    item: catalogItem({ catalog: 'https://git.acme.test/c.git' }),
    reply
  })
  assert.equal(catalog.calls.length, 1)
  assert(catalog.outcome.status === 'needsYou')
  assert.equal(catalog.outcome.todo.kind, 'approvePlugin')
  assert.equal(catalog.outcome.todo.label, 'Approve Calendar')
  assert(catalog.outcome.todo.help.includes('approve it in Orca'))
  assert.equal(
    catalog.outcome.todo.url,
    'https://orca.dev/plugins/acme.calendar?catalog=https%3A%2F%2Fgit.acme.test%2Fc.git'
  )
  const git = await applyOne({
    item: repoItem({ source: { kind: 'git', url: 'https://github.com/acme/calendar' } }),
    reply
  })
  assert(git.outcome.status === 'needsYou')
  assert.equal(git.outcome.todo.url, undefined)
  assert(git.outcome.todo.help.includes('https://github.com/acme/calendar'))
})

test('explains a turned off plugin system and other failures', async () => {
  const item = catalogItem({ catalog: 'community' })
  const messages: string[] = []
  for (const code of [
    'plugin_system_disabled',
    'plugin_not_found',
    'plugin_blocked',
    'git_auth_failed',
    'runtime_unavailable'
  ]) {
    messages.push(failure((await applyOne({ item, reply: errorReply({ code }) })).outcome))
  }
  assert(messages[0]?.includes('Plugins are turned off in Orca'))
  assert.equal(new Set(messages).size, messages.length)
  const other = await applyOne({
    item,
    reply: errorReply({ code: 'odd', message: 'It broke.\nSecond line' })
  })
  assert.equal(failure(other.outcome), 'It broke.')
  const garbage = await applyOne({ item, reply: { code: 1, stderr: 'boom' } })
  assert(failure(garbage.outcome).length > 0)
  const halfDone = await applyOne({ item, reply: { code: 0, stdout: 'nope' } })
  assert(failure(halfDone.outcome).length > 0)
})

test('one failing plugin does not stop the others', async () => {
  const { context } = await createSetup(({ args }) =>
    args.includes('acme.one') ? errorReply({ code: 'plugin_blocked' }) : installedReply('acme.two')
  )
  const items = ['acme.one', 'acme.two'].map((key) => catalogItem({ key }))
  const outcomes = await pluginsPart.apply({
    context,
    inputs: items.map((item) => ({ key: item.key, item, expected: null }))
  })
  assert.deepEqual(
    outcomes.map(({ key, status }) => [key, status]),
    [
      ['acme.one', 'failed'],
      ['acme.two', 'applied']
    ]
  )
})

test('reports a Git repo that holds another plugin', async () => {
  const { outcome } = await applyOne({
    item: repoItem({ source: { kind: 'git', url: 'https://github.com/acme/calendar' } }),
    reply: installedReply('acme.other')
  })
  assert(failure(outcome).includes('acme.other'))
})

test('refuses bad ids, catalogs, URLs and refs from the repo before running anything', async () => {
  const git = (url: string): SyncItem => repoItem({ source: { kind: 'git', url } })
  const gitRef = (ref: string): SyncItem =>
    repoItem({ source: { kind: 'git', url: 'https://github.com/acme/calendar', ref } })
  const items = [
    catalogItem({ key: '--approve' }),
    catalogItem({ key: '../calendar' }),
    catalogItem({ key: 'acme.calendar.extra' }),
    catalogItem({ key: 'Acme.calendar' }),
    catalogItem({ id: 'acme.other' }),
    catalogItem({ key: 'someone.gh44-orca-sync' }),
    catalogItem({ catalog: '--approve' }),
    catalogItem({ catalog: '/tmp/catalog' }),
    catalogItem({ catalog: 'some-name' }),
    git('--upload-pack=x'),
    git('-oProxyCommand=x@host:a/b'),
    git('ext::sh -c id'),
    git('file:///etc'),
    git('/tmp/plugin'),
    git('./plugin'),
    git('http://github.com/acme/calendar'),
    git('git://github.com/acme/calendar'),
    git('https://user:pass@github.com/acme/calendar'),
    git('https://token@github.com/acme/calendar'),
    git('ssh://git:pass@github.com/acme/calendar'),
    git('ssh://-oProxyCommand=x/acme/calendar'),
    git('git@-host:acme/calendar'),
    git('https://github.com/acme/../calendar'),
    git('https://github.com/acme/%2e%2e/calendar'),
    git('https://github.com/acme/calendar?token=1'),
    git('https://github.com/acme/calendar#next'),
    git('https://github.com/acme\\calendar'),
    git('https://github.com/acme/cal\u0000endar'),
    git(' https://github.com/acme/calendar'),
    gitRef('--approve'),
    gitRef('a..b'),
    gitRef('a b'),
    gitRef(''),
    repoItem({ source: { kind: 'other' } }),
    { key: 'acme.calendar', label: 'x', content: 'not json', encoding: 'utf8' as const }
  ]
  for (const item of items) {
    const { outcome, calls } = await applyOne({ item })
    assert.equal(outcome.status, 'failed', item.content)
    assert.equal(calls.length, 0, item.content)
    pluginsPart.describeRepoItem({ key: item.key, content: item.content })
    pluginsPart.describeChange({ key: item.key, direction: 'down', before: null, after: item.content })
  }
})

test('turns a local plugin from another computer into a to-do', async () => {
  const { context, calls } = await createSetup(() => ({}))
  const items = [repoItem({ key: 'acme.folder', name: 'Folder', source: { kind: 'local' } }), catalogItem({})]
  const blocked = await pluginsPart.findBlocked?.({ context, items })
  assert.deepEqual([...(blocked?.keys() ?? [])], ['acme.folder'])
  const todo = blocked?.get('acme.folder')
  assert.equal(todo?.kind, 'reinstallPlugin')
  assert.equal(todo?.label, 'Reinstall Folder')
  assert.equal(calls.length, 0)
  assert.deepEqual(pluginsPart.describeRepoItem({ key: 'acme.folder', content: items[0]?.content ?? '' }), {
    label: 'Folder',
    group: { id: 'acme.folder', label: 'Folder', note: LOCAL_NOTE }
  })
})

test('describes changes', () => {
  const key = 'acme.calendar'
  const content = catalogItem({}).content
  const code = catalogItem({ hasCode: true }).content
  assert.equal(
    pluginsPart.describeChange({ key, direction: 'down', before: null, after: content }),
    'install from the official catalog'
  )
  assert.equal(
    pluginsPart.describeChange({ key, direction: 'down', before: null, after: code }),
    'needs approval, from the official catalog'
  )
  assert.equal(
    pluginsPart.describeChange({ key, direction: 'up', before: content, after: null }),
    'remove from list'
  )
  for (const after of [content, code]) {
    assert.equal(pluginsPart.describeChange({ key, direction: 'up', before: null, after }), 'add to list')
    assert.equal(pluginsPart.describeChange({ key, direction: 'up', before: content, after }), 'update list')
  }
})

test('only a different place to install from is a difference', () => {
  const key = 'acme.calendar'
  const official = catalogItem({}).content
  const renamed = catalogItem({ hasCode: true }).content.replace('Calendar', 'New name')
  const community = catalogItem({ catalog: 'community' }).content
  const local = repoItem({ source: { kind: 'local' } }).content
  const isSame = (sides: { here: string; repo: string }) => pluginsPart.isSame?.({ key, ...sides })
  const merge = (sides: { here: string; repo: string }) => pluginsPart.merge?.({ key, ...sides })
  assert.equal(isSame({ here: official, repo: renamed }), true)
  assert.equal(isSame({ here: official, repo: community }), false)
  assert.equal(merge({ here: official, repo: community }), null)
  assert.equal(isSame({ here: local, repo: official }), true, 'a folder in use here stays as it is')
  assert.equal(isSame({ here: official, repo: local }), false)
  assert.equal(merge({ here: official, repo: local }), official, 'the repo learns where to install it from')
  assert.equal(merge({ here: official, repo: 'broken' }), null)
})

test('says where a plugin comes from', () => {
  const describe = (item: SyncItem) =>
    pluginsPart.describeChange({ key: item.key, direction: 'down', before: null, after: item.content })
  const git = (url: string) => describe(repoItem({ source: { kind: 'git', url } }))
  assert.equal(describe(catalogItem({ catalog: 'community' })), 'install from the community catalog')
  assert.equal(
    describe(catalogItem({ catalog: 'community', hasCode: true })),
    'needs approval, from the community catalog'
  )
  assert.equal(
    describe(catalogItem({ catalog: 'https://git.acme.test/c.git' })),
    'install from the catalog git.acme.test/c'
  )
  for (const url of [
    'https://github.com/acme/calendar.git',
    'ssh://git@github.com/acme/calendar',
    'git@github.com:acme/calendar.git'
  ]) {
    assert.equal(git(url), 'install from github.com/acme/calendar')
  }
  assert.equal(
    describe(
      repoItem({
        hasCode: true,
        source: { kind: 'git', url: 'https://github.com/acme/calendar', ref: 'next' }
      })
    ),
    'needs approval, from github.com/acme/calendar (next)'
  )
})

test('leaves entries alone that this version cannot read', () => {
  const official = catalogItem({}).content
  const isKnown = (item: SyncItem) => pluginsPart.isKnownRepoItem?.({ key: item.key, content: item.content })
  assert.equal(isKnown(catalogItem({})), true)
  assert.equal(isKnown(repoItem({ source: { kind: 'local' } })), true)
  assert.equal(isKnown(catalogItem({ key: 'someone.gh44-orca-sync' })), false)
  for (const source of [{ kind: 'future' }, { kind: 'git', url: 'file:///etc' }]) {
    const item = repoItem({ source })
    assert.equal(isKnown(item), false)
    assert.equal(pluginsPart.merge?.({ key: item.key, here: official, repo: item.content }), null)
    assert.equal(pluginsPart.isSame?.({ key: item.key, here: official, repo: item.content }), false)
  }
})
