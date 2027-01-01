import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, assert, beforeEach, test } from 'orca/testing'

import type { AppState, SettingsFileState, Todo } from '../../protocol'
import { PROGRAM_MISSING_CODE } from '../context'
import { runProgram } from '../context/create-sync-context'
import type { LocalRead, SyncContext, SyncItem, SyncPart } from '../part'
import { createWorld, type World } from '../testing'
import { createEngine, type Engine } from './index'

const SETTINGS_FILE = {
  status: 'on',
  control: 'button',
  isManaged: false,
  shouldRestart: false,
  steps: []
} as const

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

type Fake = {
  home: string
  engine: Engine
  part: SyncPart
  items: Map<string, string>
  calls: string[]
  local: Partial<LocalRead>
}

/** A computer with one part whose items are kept in memory. Keys are `<group>/<name>`. */
async function createFake(overrides: Partial<SyncPart> = {}): Promise<Fake> {
  const { home } = await world.addComputer({ isSettingsFileOn: false })
  const store = new Map<string, unknown>()
  const items = new Map<string, string>()
  const calls: string[] = []
  const local: Partial<LocalRead> = {}
  const toItem = ([key, content]: [string, string]): SyncItem => {
    const group = key.split('/')[0]
    return { key, label: key, content, encoding: 'utf8', ...(group ? { group } : {}) }
  }
  const part: SyncPart = {
    id: 'bots',
    isOnByDefault: true,
    storage: 'files',
    deletes: 'none',
    readLocal: async () => ({
      items: [...items].map(toItem),
      groups: [...new Set([...items.keys()].map((key) => key.split('/')[0] ?? key))].map((id) => ({
        id,
        label: id
      })),
      access: 'full',
      ...local
    }),
    describeRepoItem: ({ key }) => {
      const id = key.split('/')[0] ?? key
      return { label: key, group: { id, label: id } }
    },
    describeChange: ({ direction, before, after }) => `${direction} ${before} ${after}`,
    backupPaths: async () => [],
    apply: async ({ inputs }) => {
      calls.push('apply')
      for (const { key, item } of inputs) if (item) items.set(key, item.content)
      return inputs.map(({ key }) => ({ key, status: 'applied' }))
    },
    ...overrides
  }
  const context: SyncContext = {
    home,
    platform: process.platform,
    hostId: 'one',
    run: (params) => runProgram({ ...params, home, platform: process.platform }),
    store: {
      get: async (key) => structuredClone(store.get(key)),
      set: async ({ key, value }) => void store.set(key, structuredClone(value))
    },
    log: () => undefined
  }
  const read = async (): Promise<SettingsFileState> => ({ ...SETTINGS_FILE, steps: [] })
  const engine = createEngine({ context, parts: [part], settingsFile: { read, probe: read, set: read } })
  await (Object.keys(world.github.read().repos).length === 0
    ? engine.createRepo('gh44-orca-data')
    : engine.connectRepo('gh44-orca-data'))
  return { home, engine, part, items, calls, local }
}

function ready(state: AppState): Extract<AppState, { status: 'ready' }> {
  assert(state.status === 'ready')
  return state
}

async function applyAll(engine: Engine): Promise<Extract<AppState, { status: 'ready' }>> {
  return ready(await engine.apply(ready(await engine.check()).changes.map(({ id }) => id)))
}

const createTodo = (id: string): Todo => ({ id, kind: 'signInTool', label: id, help: 'Do it.' })

test('kept to-dos stay until both sides are the same, and a new value is offered again', async () => {
  let round = 1
  const fake = await createFake({
    apply: async ({ inputs }) =>
      inputs.flatMap(({ key }) =>
        [1, 2].map((tool) => ({ key, status: 'needsYou', todo: createTodo(`r${round}-${tool}`) }))
      )
  })
  await world.commitToRepo({ files: [{ path: 'bots/planner/tools.json', text: 'one' }] })
  const first = await applyAll(fake.engine)
  assert.deepEqual([first.todos.map(({ id }) => id), first.changes, first.skips], [['r1-1', 'r1-2'], [], []])
  assert.deepEqual(ready(await fake.engine.check()).todos.length, 2)

  await world.commitToRepo({ files: [{ path: 'bots/planner/tools.json', text: 'two' }] })
  round = 2
  assert.equal(ready(await fake.engine.check()).changes.length, 1)
  const second = await applyAll(fake.engine)
  assert.deepEqual([second.todos.map(({ id }) => id), second.changes], [['r2-1', 'r2-2'], []])

  fake.items.set('planner/tools.json', 'two')
  assert.deepEqual(ready(await fake.engine.check()).todos, [])
})

test('a kept to-do also ends when the part calls both sides the same', async () => {
  const fake = await createFake({
    isSame: ({ here }) => here === 'signed in',
    apply: async ({ inputs }) => inputs.map(({ key }) => ({ key, status: 'needsYou', todo: createTodo('t') }))
  })
  await world.commitToRepo({ files: [{ path: 'bots/planner/tools.json', text: 'one' }] })
  assert.equal((await applyAll(fake.engine)).todos.length, 1)
  fake.items.set('planner/tools.json', 'signed in')
  const state = ready(await fake.engine.check())
  assert.deepEqual([state.todos, state.changes], [[], []])
})

test('a kept to-do ends when only an upload is left', async () => {
  const fake = await createFake({
    merge: ({ here, repo }) => (here.includes(repo) ? here : `${here} ${repo}`),
    apply: async ({ inputs }) => inputs.map(({ key }) => ({ key, status: 'needsYou', todo: createTodo('t') }))
  })
  await world.commitToRepo({ files: [{ path: 'bots/planner/tools.json', text: 'linear' }] })
  assert.equal((await applyAll(fake.engine)).todos.length, 1)
  fake.items.set('planner/tools.json', 'linear and another')
  const state = ready(await fake.engine.check())
  assert.deepEqual([state.todos, state.changes.map(({ direction }) => direction)], [[], ['up']])
})

test('a part with a problem offers nothing, keeps its to-dos and base, and deletes nothing', async () => {
  let isBlockedAsked = false
  const fake = await createFake({
    deletes: 'both',
    findBlocked: async () => {
      isBlockedAsked = true
      return new Map()
    },
    apply: async ({ inputs }) => inputs.map(({ key }) => ({ key, status: 'needsYou', todo: createTodo('t') }))
  })
  fake.items.set('planner/a.md', 'a')
  await applyAll(fake.engine)
  await world.commitToRepo({ files: [{ path: 'bots/planner/b.md', text: 'b' }] })
  await applyAll(fake.engine)

  isBlockedAsked = false
  Object.assign(fake.local, { items: [], problem: 'Fix the file.' })
  const broken = await applyAll(fake.engine)
  assert.deepEqual([broken.changes, broken.todos.length, isBlockedAsked], [[], 1, false])
  assert.deepEqual(
    broken.skips.map((skip) => [skip.label, skip.reason === 'failed' && skip.message]),
    [['Bots', 'Fix the file.']]
  )
  assert.equal(await world.readRepoFile('bots/planner/a.md'), 'a')

  delete fake.local.items
  delete fake.local.problem
  fake.items.set('planner/a.md', 'a2')
  assert.deepEqual(
    ready(await fake.engine.check()).changes.map(({ detail }) => detail),
    ['up a a2']
  )
})

test('blocked items are one to-do and no change', async () => {
  const fake = await createFake({
    findBlocked: async ({ items }) => new Map(items.map(({ key }) => [key, createTodo('createBot:scout')]))
  })
  await world.commitToRepo({
    files: [
      { path: 'bots/scout/a.md', text: 'a' },
      { path: 'bots/scout/b.md', text: 'b' }
    ]
  })
  const state = ready(await fake.engine.check())
  assert.deepEqual([state.changes, state.todos], [[], [createTodo('createBot:scout')]])
  assert.deepEqual(state.parts[0]?.groups, [{ id: 'scout', label: 'scout', isOn: true }])
})

test('a group that is off is left out both ways, and a new one starts on', async () => {
  const fake = await createFake()
  await world.commitToRepo({ files: [{ path: 'bots/scout/a.md', text: 'a' }] })
  fake.items.set('planner/a.md', 'mine')
  await fake.engine.check()
  await fake.engine.setSelection({ part: 'bots', group: 'scout', isOn: false })
  const state = ready(await fake.engine.setSelection({ part: 'bots', group: 'planner', isOn: false }))
  assert.deepEqual([state.changes, state.parts[0]?.groups.map(({ isOn }) => isOn)], [[], [false, false]])
  fake.items.set('reviewer/a.md', 'new')
  assert.deepEqual((await applyAll(fake.engine)).changes, [])
  assert.deepEqual((await world.repoGit('ls-tree', '-r', '--name-only', 'main')).trim().split('\n'), [
    'bots/reviewer/a.md',
    'bots/scout/a.md',
    'gh44-orca-sync.json'
  ])
  assert.equal(fake.items.has('scout/a.md'), false)
})

test('a merge that writes both sides says so for each side, and shows both', async () => {
  const fake = await createFake({
    merge: ({ here, repo }) => [...new Set([...here.split('\n'), ...repo.split('\n')])].join('\n')
  })
  await world.commitToRepo({ files: [{ path: 'bots/planner/MEMORY.md', text: 'b' }] })
  fake.items.set('planner/MEMORY.md', 'a')
  const [change] = ready(await fake.engine.check()).changes
  assert(change)
  assert.deepEqual([change.direction, change.detail], ['both', 'here down a a\nb · repo up b a\nb'])
  assert.deepEqual(await fake.engine.viewChange(change.id), {
    views: [
      { target: 'here', lines: [{ kind: 'added', text: 'b' }], hiddenCount: 0 },
      { target: 'repo', lines: [{ kind: 'added', text: 'a' }], hiddenCount: 0 }
    ]
  })
  const state = await applyAll(fake.engine)
  assert.deepEqual(state.changes, [])
  assert.equal(fake.items.get('planner/MEMORY.md'), 'a\nb')
  assert.equal(await world.readRepoFile('bots/planner/MEMORY.md'), 'a\nb')
})

test('a failed item is a skip in that answer and is offered again, the others are done', async () => {
  const fake = await createFake({
    apply: async ({ inputs }) =>
      inputs.map(({ key }) =>
        key.endsWith('a.md')
          ? { key, status: 'failed', message: 'No.' }
          : { key, status: 'needsYou', todo: createTodo('t') }
      )
  })
  await world.commitToRepo({
    files: [
      { path: 'bots/planner/a.md', text: 'a' },
      { path: 'bots/planner/b.md', text: 'b' }
    ]
  })
  const state = await applyAll(fake.engine)
  assert.deepEqual([state.changes, state.skips.map(({ label }) => label)], [[], ['planner/a.md']])
  assert.deepEqual(
    ready(await fake.engine.check()).changes.map(({ label }) => label),
    ['planner/a.md']
  )
})

test('a part that throws fails alone and its message stays inside', async () => {
  const fake = await createFake({
    readLocal: async () => {
      throw new Error('Unexpected token in "my-private-text"')
    }
  })
  const state = ready(await fake.engine.check())
  assert.equal(state.skips.length, 1)
  assert(!JSON.stringify(state).includes('my-private-text'))
})

test('leftovers of a sync that was cut off are not uploaded', async () => {
  const fake = await createFake()
  fake.items.set('planner/a.md', 'a')
  await applyAll(fake.engine)
  const clonePath = join(fake.home, '.gh44-orca-sync', 'repo')
  await writeFile(join(clonePath, 'bots', 'planner', 'left.md'), 'left')
  await writeFile(join(clonePath, 'bots', 'planner', 'a.md'), 'half')
  fake.items.set('planner/c.md', 'c')
  await applyAll(fake.engine)
  assert.equal(await readFile(join(clonePath, 'bots', 'planner', 'a.md'), 'utf8'), 'a')
  assert(!(await world.repoGit('ls-tree', '-r', '--name-only', 'main')).includes('left.md'))
})

test('says when gh is not installed', async () => {
  const context: SyncContext = {
    home: '/nowhere',
    platform: 'linux',
    hostId: 'one',
    run: async () => ({ code: PROGRAM_MISSING_CODE, stdout: '', stderr: '' }),
    store: { get: async () => null, set: async () => undefined },
    log: () => undefined
  }
  const read = async (): Promise<SettingsFileState> => ({ ...SETTINGS_FILE, steps: [] })
  const engine = createEngine({ context, parts: [], settingsFile: { read, probe: read, set: read } })
  assert.deepEqual(await engine.check(), {
    status: 'signedOut',
    command: 'gh auth login',
    reason: 'ghMissing'
  })
})

test('a repo item this version can not use is shown only when this computer has one too', async () => {
  const fake = await createFake({ isKnownRepoItem: ({ content }) => content !== 'from the future' })
  fake.items.set('planner/a.md', 'mine')
  await world.commitToRepo({
    files: [
      { path: 'bots/planner/a.md', text: 'from the future' },
      { path: 'bots/planner/b.md', text: 'from the future' }
    ]
  })
  const state = await applyAll(fake.engine)
  assert.deepEqual(state.changes, [])
  assert.deepEqual(
    state.skips.map((skip) => [skip.label, skip.reason === 'failed' && skip.message]),
    [['planner/a.md', 'The copy in the repo can not be used by this version, so it was left out.']]
  )
  assert.deepEqual([...fake.items], [['planner/a.md', 'mine']])
  assert.equal(await world.readRepoFile('bots/planner/a.md'), 'from the future')
})

test('an item keeps its itemId when its content changes, and an unknown id has no lines', async () => {
  const fake = await createFake()
  fake.items.set('planner/a.md', 'one\ntwo')
  const [first] = ready(await fake.engine.check()).changes
  fake.items.set('planner/a.md', 'one\nthree')
  const [second] = ready(await fake.engine.check()).changes
  assert(first && second)
  assert.equal(first.itemId, second.itemId)
  assert.notEqual(first.id, second.id)
  assert.notEqual(first.itemId, first.id)
  await assert.rejects(fake.engine.viewChange(first.id), /stale_check: /)
})

test('a part gets what was compared, so it can refuse to write over anything else', async () => {
  const seen: unknown[] = []
  const fake = await createFake({
    apply: async ({ inputs }) => {
      seen.push(...inputs.map(({ key, expected }) => [key, expected]))
      return inputs.map(({ key }) => ({ key, status: 'applied' }))
    }
  })
  fake.items.set('planner/a.md', 'mine')
  await world.commitToRepo({
    files: [
      { path: 'bots/planner/a.md', text: 'theirs' },
      { path: 'bots/planner/b.md', text: 'new' }
    ]
  })
  await applyAll(fake.engine)
  assert.deepEqual(seen, [
    ['planner/a.md', { content: 'mine', encoding: 'utf8' }],
    ['planner/b.md', null]
  ])
})

test('a to-do kept by a merge that was also uploaded is not offered again at once', async () => {
  const fake = await createFake({
    merge: ({ here, repo }) => (repo.includes(here) ? repo : `${here}+${repo}`),
    apply: async ({ inputs }) => inputs.map(({ key }) => ({ key, status: 'needsYou', todo: createTodo('t') }))
  })
  await world.commitToRepo({ files: [{ path: 'bots/planner/tools.json', text: 'b' }] })
  fake.items.set('planner/tools.json', 'a')
  const state = await applyAll(fake.engine)
  assert.equal(await world.readRepoFile('bots/planner/tools.json'), 'a+b')
  assert.deepEqual([state.changes, state.todos.length], [[], 1])
})

test('the warning of a group reaches the panel, cleaned', async () => {
  const fake = await createFake()
  const secret = ['ghp', 'a1B2c3D4e5'.repeat(4)].join('_')
  fake.local.groups = [
    { id: 'planner', label: 'Planner', warning: 'Your theme needs it' },
    { id: 'scout', label: 'Scout', warning: secret }
  ]
  const { parts } = ready(await fake.engine.check())
  assert.deepEqual(
    parts[0]?.groups.map(({ warning }) => warning),
    ['Your theme needs it', 'Hidden, it looks like a secret']
  )
})
