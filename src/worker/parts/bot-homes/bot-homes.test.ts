import { mkdir, readdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { botsPart } from '../bots'
import { memoryPart } from '../memory'
import { skillsPart } from '../skills'
import { applyItem, createComputer, textItem, writeFiles } from './bot-homes.test-fixture'
import { describeTextChange, isBotSlug, labelOfSlug, toBotSlug } from './index'

const SAMPLES = [
  { part: botsPart, file: 'SOUL.md', linked: 'SOUL.md' },
  { part: skillsPart, file: 'triage/SKILL.md', linked: 'triage/SKILL.md' },
  { part: memoryPart, file: 'MEMORY.md', linked: 'topics/deploys.md' }
]

test('gives a plain name a plain slug and every other name its own stable one', () => {
  assert.equal(toBotSlug('Planner'), 'planner')
  assert.equal(toBotSlug('Code Reviewer 2'), 'code-reviewer-2')
  const names = [
    'Planner',
    'planner',
    'PLANNER',
    'Planner!',
    'Plan ner',
    'Pla-nner',
    '計画',
    '🤖',
    '../etc',
    'Con',
    'A'.repeat(64)
  ]
  const slugs = names.map(toBotSlug)
  assert.equal(new Set(slugs).size, names.length)
  assert.deepEqual(names.map(toBotSlug), slugs)
  for (const slug of slugs) assert(isBotSlug(slug), slug)
  // A name that spells out another name's slug does not take it.
  assert.notEqual(toBotSlug(labelOfSlug(toBotSlug('PLANNER'))), toBotSlug('PLANNER'))
})

test('matches a bot by name across computers with different ids', async () => {
  const one = await createComputer({
    idPrefix: 'one',
    bots: [{ name: 'Planner', files: { 'SOUL.md': 'Plan.\n' } }]
  })
  const two = await createComputer({
    idPrefix: 'two',
    bots: [{ name: 'Reviewer' }, { name: 'Planner', files: { 'SOUL.md': 'Old.\n' } }]
  })
  const read = await botsPart.readLocal(one.context)
  assert.deepEqual(read.groups, [{ id: 'planner', label: 'Planner' }])
  assert.equal(JSON.stringify(read).includes('one-0'), false)
  const item = read.items.find(({ key }) => key === 'planner/SOUL.md')
  assert(item)
  assert.deepEqual(await applyItem({ part: botsPart, context: two.context, item }), [
    { key: 'planner/SOUL.md', status: 'applied' }
  ])
  assert.equal(await two.read({ name: 'Planner', path: 'SOUL.md' }), 'Plan.\n')
  assert.deepEqual(one.calls[0]?.args, ['bot', 'list', '--json'])
})

test('ignores leftover folders and bots on other computers', async () => {
  const { context } = await createComputer({
    extraRows: [{ id: 'far', name: 'Scout', server: { name: 'mini', on: 'mini' } }],
    bots: [
      { name: 'Planner', files: { 'SOUL.md': 'x' } },
      { name: 'Reviewer', isLeftover: true, files: { 'SOUL.md': 'left' } }
    ]
  })
  const read = await botsPart.readLocal(context)
  assert.deepEqual(
    read.groups.map(({ id }) => id),
    ['planner']
  )
  assert(read.items.every(({ group }) => group === 'planner'))
})

test('offers one to-do per bot that is missing here, and creates nothing', async () => {
  const { context } = await createComputer({ bots: [{ name: 'Planner' }] })
  await writeFiles({
    folder: join(context.home, '.gh44-orca-sync', 'repo', 'bots', toBotSlug('QA scout')),
    files: { 'about.json': JSON.stringify({ name: 'QA scout' }) }
  })
  const qa = toBotSlug('QA scout')
  for (const { part, file } of SAMPLES) {
    const items = ['planner', 'scout', qa].map((slug) => textItem({ key: `${slug}/${file}`, content: 'x' }))
    const blocked = await part.findBlocked?.({ context, items })
    assert(blocked)
    assert.deepEqual([...blocked.keys()], [`scout/${file}`, `${qa}/${file}`])
    assert.deepEqual(blocked.get(`scout/${file}`), {
      id: 'createBot:scout',
      kind: 'createBot',
      label: 'Create Scout',
      help: 'Create it with New bot, using this exact name. Then sync again.'
    })
    assert.equal(blocked.get(`${qa}/${file}`)?.label, 'Create QA scout')
    const [outcome] = await applyItem({
      part,
      context,
      item: textItem({ key: `scout/${file}`, content: 'x' })
    })
    assert.equal(outcome?.status, 'failed')
  }
  assert.deepEqual(await readdir(join(context.home, '.orca', 'bots')), ['folder-0'])
})

test('takes no name from the repo that does not fit its folder', async () => {
  const { context } = await createComputer({ bots: [] })
  const slug = toBotSlug('ops BOT')
  const blocked = await botsPart.findBlocked?.({
    context,
    items: [textItem({ key: `${slug}/about.json`, content: '{"name":"Other"}' })]
  })
  const todo = blocked?.get(`${slug}/about.json`)
  assert.equal(todo?.label.includes('Other'), false)
  assert.equal(todo?.help.includes('exact name'), true)
  assert.equal(todo?.help.startsWith('Create it with'), false)
})

test('reports a problem when the bot list cannot be read', async () => {
  const replies = [
    { code: 1 },
    { stdout: 'not json' },
    { stdout: '{"ok":false}' },
    { stdout: '{"ok":true,"result":{"bots":[{"id":1}]}}' }
  ]
  for (const reply of replies) {
    const { context } = await createComputer({
      reply,
      bots: [{ name: 'Planner', files: { 'SOUL.md': 'x' } }]
    })
    for (const { part } of SAMPLES) {
      assert.deepEqual(await part.readLocal(context), {
        items: [],
        groups: [],
        access: 'downloadOnly',
        problem: 'Bots cannot be read. Open Orca, then check again.'
      })
      const items = [textItem({ key: 'scout/SOUL.md', content: 'x' })]
      assert.equal((await part.findBlocked?.({ context, items }))?.size, 0)
    }
  }
})

test('refuses paths that leave the bot folder', async () => {
  const { context, homeOf } = await createComputer({ bots: [{ name: 'Planner' }] })
  const before = await readdir(homeOf('Planner'))
  const keys = [
    '../planner/SOUL.md',
    '/planner/SOUL.md',
    'planner/../SOUL.md',
    'planner/bot.json',
    'planner/AGENTS.md',
    'planner/skill/../../SOUL.md',
    'planner/skill/..\\x',
    'planner/skill/a\0b',
    'planner/skill//x',
    'planner/skill/.git/config',
    'planner/skill/C:x',
    'planner/topics/../x.md',
    'planner'
  ]
  for (const { part } of SAMPLES) {
    for (const key of keys) {
      assert.equal(part.isKnownRepoItem?.({ key, content: 'bad' }), false)
      const [outcome] = await applyItem({ part, context, item: textItem({ key, content: 'bad' }) })
      assert.equal(outcome?.status, 'failed', `${part.id} ${key}`)
      assert.equal((await part.localPath?.({ context, key })) ?? null, null)
      assert.deepEqual(await part.backupPaths({ context, keys: [key] }), [])
    }
  }
  for (const { part, file } of SAMPLES) {
    assert.equal(part.isKnownRepoItem?.({ key: `planner/${file}`, content: '' }), true)
  }
  assert.deepEqual(await readdir(homeOf('Planner')), before)
})

test('neither reads nor writes through symlinks', async () => {
  const { context, homeOf } = await createComputer({ bots: [{ name: 'Planner' }] })
  const outside = join(context.home, 'outside')
  await writeFiles({
    folder: outside,
    files: { 'SOUL.md': 'secret', 'deploys.md': 'secret', 'triage/SKILL.md': 'secret' }
  })
  await symlink(join(outside, 'SOUL.md'), join(homeOf('Planner'), 'SOUL.md'))
  await symlink(outside, join(homeOf('Planner'), 'memory'))
  await symlink(outside, join(homeOf('Planner'), 'skills'))
  for (const { part, linked } of SAMPLES) {
    assert.equal(JSON.stringify(await part.readLocal(context)).includes('secret'), false)
    const key = `planner/${linked}`
    const [outcome] = await applyItem({ part, context, item: textItem({ key, content: 'new' }) })
    assert.equal(outcome?.status, 'failed')
    assert.deepEqual(await part.backupPaths({ context, keys: [key] }), [])
  }
})

test('does not use a bot folder that is a symlink or claimed twice', async () => {
  const { context, homeOf } = await createComputer({
    bots: [{ name: 'Planner', isLeftover: true, files: { 'SOUL.md': 'x' } }],
    extraRows: [{ id: 'here-0', name: 'Planner' }]
  })
  const root = join(context.home, '.orca', 'bots')
  const copy = { 'bot.json': '{"id":"here-0"}', 'SOUL.md': 'copy' }
  await writeFiles({ folder: join(context.home, 'elsewhere'), files: copy })
  await symlink(join(context.home, 'elsewhere'), join(root, 'a-link'))
  assert.equal((await botsPart.readLocal(context)).items.length, 2)
  await mkdir(join(root, 'copy'))
  await writeFiles({ folder: join(root, 'copy'), files: copy })
  const read = await botsPart.readLocal(context)
  assert.deepEqual(read.items, [])
  assert.match(read.groups[0]?.note ?? '', /Two folders/)
  const [outcome] = await applyItem({
    part: botsPart,
    context,
    item: textItem({ key: 'planner/SOUL.md', content: 'new' })
  })
  assert.equal(outcome?.status, 'failed')
  assert(homeOf('Planner'))
})

test('counts added and removed lines', () => {
  assert.equal(describeTextChange({ before: null, after: 'a\n' }), 'new')
  assert.equal(describeTextChange({ before: 'a\nb\nc\n', after: 'a\nx\ny\nc\n' }), '+2 −1')
  assert.equal(describeTextChange({ before: 'a\n', after: 'a\nb\n' }), '+1')
  assert.equal(describeTextChange({ before: 'a\nb\n', after: 'b\n' }), '−1')
  assert.equal(describeTextChange({ before: 'a', after: 'a\n' }), 'line endings')
  const long = Array.from({ length: 5000 }, (_, index) => `line ${index}`)
  const other = long.map((line) => `${line}!`)
  assert.equal(describeTextChange({ before: long.join('\n'), after: other.join('\n') }), '+5000 −5000')
})

test('writes only over what was shown', async () => {
  const changed = 'It changed on this computer meanwhile. Check again.'
  const targets = [
    { part: botsPart, key: 'planner/SOUL.md', path: 'SOUL.md' },
    { part: skillsPart, key: 'planner/triage/SKILL.md', path: 'skills/triage/SKILL.md' },
    { part: memoryPart, key: 'planner/topics/deploys.md', path: 'memory/deploys.md' }
  ]
  for (const { part, key, path } of targets) {
    const { context, homeOf, read } = await createComputer({
      bots: [{ name: 'Planner', files: { [path]: 'edited' } }]
    })
    const item = textItem({ key, content: 'from the repo' })
    const failed = [{ key, status: 'failed', message: changed }]
    const shown = { content: 'shown', encoding: 'utf8' } as const
    assert.deepEqual(await applyItem({ part, context, item, expected: shown }), failed)
    assert.deepEqual(await applyItem({ part, context, item, expected: null }), failed)
    assert.equal(await read({ name: 'Planner', path }), 'edited')
    await rm(join(homeOf('Planner'), path))
    assert.deepEqual(await applyItem({ part, context, item, expected: shown }), failed)
    assert.deepEqual(await applyItem({ part, context, item, expected: null }), [{ key, status: 'applied' }])
    assert.equal(await read({ name: 'Planner', path }), 'from the repo')
  }
})

test('never replaces a file that is left out here', async () => {
  const large = 'x'.repeat(1024 * 1024 + 1)
  const binary = Buffer.from([0xff, 0x00])
  const targets = [
    { part: botsPart, key: 'planner/SOUL.md', path: 'SOUL.md' },
    { part: memoryPart, key: 'planner/MEMORY.md', path: 'MEMORY.md' },
    { part: memoryPart, key: 'planner/topics/deploys.md', path: 'memory/deploys.md' }
  ]
  for (const { part, key, path } of targets) {
    for (const content of [large, binary]) {
      const { context, read } = await createComputer({
        bots: [{ name: 'Planner', files: { [path]: content } }]
      })
      const before = await read({ name: 'Planner', path })
      assert.match((await part.readLocal(context)).groups[0]?.note ?? '', /[Ll]eft out/)
      const item = textItem({ key, content: 'repo' })
      const blocked = await part.findBlocked?.({ context, items: [item] })
      assert.equal(blocked?.get(key)?.id, 'leftOut:planner')
      const [outcome] = await applyItem({ part, context, item })
      assert(outcome?.status === 'failed')
      assert.match(outcome.message, /left out/)
      assert.equal(await read({ name: 'Planner', path }), before)
    }
  }
})

test('stops an apply without a backup when the bot list fails', async () => {
  const { context } = await createComputer({ reply: { code: 1 }, bots: [{ name: 'Planner' }] })
  for (const { part, file } of SAMPLES) {
    const key = `planner/${file}`
    await assert.rejects(
      part.backupPaths({ context, keys: [key] }),
      /^Error: not_supported: Bots cannot be read, so nothing was changed\. Open Orca, then try again\.$/
    )
    assert.equal(await part.localPath?.({ context, key }), null)
  }
})

test('gives one to-do for a bot whose folder is missing or doubled', async () => {
  const { context, homeOf } = await createComputer({ bots: [{ name: 'Planner' }, { name: 'Scout' }] })
  const root = join(context.home, '.orca', 'bots')
  await rm(homeOf('Planner'), { recursive: true })
  await writeFiles({ folder: join(root, 'copy'), files: { 'bot.json': '{"id":"here-1"}' } })
  for (const { part, file } of SAMPLES) {
    const items = ['planner', 'scout'].map((slug) => textItem({ key: `${slug}/${file}`, content: 'x' }))
    const todos = [...((await part.findBlocked?.({ context, items })) ?? [])].map(([, todo]) => todo)
    assert.deepEqual(
      todos.map(({ id, label }) => [id, label]),
      [
        ['botFolder:planner', 'Fix the folder of Planner'],
        ['botFolder:scout', 'Fix the folder of Scout']
      ]
    )
    assert.match(todos[0]?.help ?? '', /missing/)
    assert.match(todos[1]?.help ?? '', /Two folders/)
  }
})

test('asks Orca once per check, and again for an apply', async () => {
  const { context, calls } = await createComputer({ bots: [{ name: 'Planner', files: { 'SOUL.md': 'x' } }] })
  await Promise.all(SAMPLES.map(({ part }) => part.readLocal(context)))
  await botsPart.findBlocked?.({ context, items: [textItem({ key: 'scout/SOUL.md', content: 'x' })] })
  assert.equal(calls.length, 1)
  const item = textItem({ key: 'planner/SOUL.md', content: 'y' })
  await botsPart.apply({ context, inputs: [{ key: item.key, item, expected: null }] })
  assert.equal(calls.length, 2)
})

test('asks Orca again after a failed list', async () => {
  const reply = { code: 1 }
  const { context } = await createComputer({ reply, bots: [{ name: 'Planner' }] })
  assert((await botsPart.readLocal(context)).problem)
  reply.code = 0
  assert.equal((await botsPart.readLocal(context)).problem, undefined)
})
