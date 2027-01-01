import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, assert, beforeEach, test } from 'orca/testing'

import { createWorld, FONT, readAllFiles, type Computer, type World } from './testing'

const CREDENTIAL = 'orca-credential-of-the-planner'
const JOURNAL = 'What the planner did today'
const SOUL = '# Planner\n\nPlans the week.\n'
const OLD_SOUL = '# Planner\n\nAn older text.\n'
const TOOL_URL = 'https://tools.example.com/mcp'
const CATALOG_URL = 'https://github.com/stablyai/orca-plugins.git'

type TestBot = { name: string; files: Record<string, string> }

const createCatalogPlugin = ({ id, execution }: { id: string; execution: 'data' | 'trusted-worker' }) => ({
  pluginKey: `acme.${id.toLowerCase()}`,
  name: id,
  execution,
  bundled: false,
  source: { kind: 'marketplace', marketplace: { reference: CATALOG_URL } }
})
const THEME = createCatalogPlugin({ id: 'Theme', execution: 'data' })
const CALENDAR = createCatalogPlugin({ id: 'Calendar', execution: 'trusted-worker' })
const DRAFT = { ...THEME, pluginKey: 'local.draft', name: 'Draft', source: { kind: 'dev' } }

async function setUpOrca({
  computer,
  bots,
  plugins
}: {
  computer: Computer
  bots: TestBot[]
  plugins: unknown[]
}): Promise<void> {
  const listed = bots.map(({ name }) => ({ id: `${name}-${computer.home.at(-1)}`, name }))
  await computer.write({
    path: 'orca-stand-in.json',
    text: JSON.stringify({ plugins, bots: listed, catalog: [THEME, CALENDAR] })
  })
  for (const [index, { files }] of bots.entries()) {
    const all = { 'bot.json': JSON.stringify(listed[index]), ...files }
    for (const [path, text] of Object.entries(all)) {
      await computer.write({ path: `.orca/bots/bot-${index}/${path}`, text })
    }
  }
}

async function turnOnEverything(computer: Computer): Promise<void> {
  for (const part of ['skills', 'memory'] as const) {
    await computer.worker.request('selection.set', { part, isOn: true })
  }
}

let world: World
beforeEach(async () => {
  world = await createWorld()
})
afterEach(() => world.dispose())

test('a new computer gets the whole setup, and both end up the same', async () => {
  const first = await world.addComputer({ settings: { [FONT]: 14 } })
  await first.write({
    path: '.orca/keybindings.json',
    text: JSON.stringify({ version: 1, keybindings: { 'tab.next': ['Mod+J'] } })
  })
  await setUpOrca({
    computer: first,
    plugins: [THEME, CALENDAR, DRAFT],
    bots: [
      {
        name: 'Planner',
        files: {
          'SOUL.md': SOUL,
          'MEMORY.md': '# Memory\n\n- Weeks start on Monday\n',
          'memory/travel.md': 'Prefers trains.\n',
          'memory/journal/2026-01-05.md': JOURNAL,
          'skills/triage/SKILL.md': 'Sort by due date.\n',
          '.orca/bot-tools.json': JSON.stringify({
            servers: [{ name: 'tracker', url: TOOL_URL, credential: CREDENTIAL }]
          })
        }
      },
      { name: 'Reviewer', files: { 'SOUL.md': '# Reviewer\n' } }
    ]
  })
  await first.worker.request('repo.create', { name: 'gh44-orca-data' })
  await turnOnEverything(first)
  await first.worker.request('settingsFile.check')
  const uploaded = await first.sync()
  assert.deepEqual([uploaded.changes, uploaded.skips], [[], []])

  const repoFiles = (await world.repoGit('ls-tree', '-r', '--name-only', 'main')).trim().split('\n')
  assert(repoFiles.includes('bots/planner/SOUL.md'))
  assert(repoFiles.includes('memory/planner/topics/travel.md'))
  assert.equal(repoFiles.filter((path) => /journal|AGENTS|CLAUDE|bot\.json/.test(path)).length, 0)
  const history = await world.repoGit('log', '-p', '--all')
  assert(!history.includes(CREDENTIAL) && !history.includes(JOURNAL) && !history.includes(first.home))

  const second = await world.addComputer({ settings: { [FONT]: 12 } })
  const planner = '.orca/bots/bot-0'
  await setUpOrca({
    computer: second,
    plugins: [],
    bots: [
      {
        name: 'Planner',
        files: { 'SOUL.md': OLD_SOUL, 'MEMORY.md': '# Memory\n\n- Lunch is at noon\n' }
      }
    ]
  })
  await second.worker.request('repo.connect', { repo: 'gh44-orca-data' })
  await turnOnEverything(second)
  const before = await second.check()
  assert.deepEqual([...new Set(before.changes.map(({ part }) => part))].toSorted(), [
    'bots',
    'memory',
    'plugins',
    'settings',
    'shortcuts',
    'skills'
  ])
  assert.equal(await second.read(`${planner}/SOUL.md`), OLD_SOUL)
  assert.equal((await second.readSettings())[FONT], 12)

  const after = await second.sync()
  assert.deepEqual([after.changes, after.skips], [[], []])
  assert.equal((await second.readSettings())[FONT], 14)
  assert.match(await second.read('.orca/keybindings.json'), /Mod\+J/)
  assert.equal(await second.read(`${planner}/SOUL.md`), SOUL)
  assert.equal(await second.read(`${planner}/memory/travel.md`), 'Prefers trains.\n')
  assert.equal(await second.read(`${planner}/skills/triage/SKILL.md`), 'Sort by due date.\n')
  const memory = await second.read(`${planner}/MEMORY.md`)
  assert.match(memory, /Weeks start on Monday/)
  assert.match(memory, /Lunch is at noon/)
  assert.match(await readAllFiles(join(second.home, '.gh44-orca-sync', 'backups')), /An older text/)

  assert.deepEqual(after.todos.map(({ kind, label }) => [kind, label]).toSorted(), [
    ['approvePlugin', 'Approve Calendar'],
    ['createBot', 'Create Reviewer'],
    ['reinstallPlugin', 'Reinstall Draft'],
    ['signInTool', 'Add tracker to Planner']
  ])
  assert.deepEqual(await readdir(join(second.home, '.orca', 'bots')), ['bot-0'])
  const installed = JSON.parse(await readFile(join(second.home, 'orca-stand-in.json'), 'utf8')).plugins
  assert.deepEqual(
    installed.map(({ pluginKey }: { pluginKey: string }) => pluginKey),
    ['acme.theme']
  )

  await first.sync()
  assert.match(await first.read(`${planner}/MEMORY.md`), /Lunch is at noon/)
  assert.deepEqual((await first.check()).changes, [])
  assert.deepEqual((await second.check()).changes, [])
})
