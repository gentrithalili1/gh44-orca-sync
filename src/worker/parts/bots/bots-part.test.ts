import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { toBotSlug } from '../bot-homes'
import { applyItem, createComputer, textItem, writeFiles } from '../bot-homes/bot-homes.test-fixture'
import { botsPart } from './index'

const CREDENTIAL = 'cred_do_not_leak'
const UPLOAD = { avatar: 'upload:0123456789abcdef' }

function picture(params: { side?: number; tail?: string } = {}): Uint8Array {
  const { side = 512, tail = '' } = params
  const header = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header)
  header.writeUInt32BE(13, 8)
  header.write('IHDR', 12, 'latin1')
  header.writeUInt32BE(side, 16)
  header.writeUInt32BE(side, 20)
  return Buffer.concat([header, Buffer.from(tail)])
}

const toolsFile = (servers: unknown): Record<string, string> => ({
  '.orca/bot-tools.json': JSON.stringify({ servers, other: CREDENTIAL })
})
const toolsText = (tools: unknown[]): string => `${JSON.stringify({ tools }, null, 2)}\n`
const toolsItem = (tools: unknown[]) => textItem({ key: 'planner/tools.json', content: toolsText(tools) })

async function readTools(servers: unknown) {
  const { context, logs } = await createComputer({ bots: [{ name: 'Planner', files: toolsFile(servers) }] })
  const read = await botsPart.readLocal(context)
  assert.equal(JSON.stringify([read, logs]).includes(CREDENTIAL), false)
  return { content: read.items.find(({ key }) => key === 'planner/tools.json')?.content, read }
}

test('reads the name and instructions, and never the files Orca writes', async () => {
  const { context } = await createComputer({
    bots: [
      { name: 'Planner', files: { 'SOUL.md': 'Plan.', 'AGENTS.md': 'x', 'CLAUDE.md': 'x', 'MEMORY.md': 'x' } }
    ]
  })
  const { items, access } = await botsPart.readLocal(context)
  assert.equal(access, 'full')
  assert.deepEqual(items, [
    {
      key: 'planner/about.json',
      label: 'Planner name',
      group: 'planner',
      content: '{\n  "name": "Planner"\n}\n',
      encoding: 'utf8'
    },
    {
      key: 'planner/SOUL.md',
      label: 'Planner instructions',
      group: 'planner',
      content: 'Plan.',
      encoding: 'utf8'
    }
  ])
  assert.deepEqual(botsPart.describeRepoItem({ key: 'scout/SOUL.md', content: '' }), {
    label: 'Scout instructions',
    group: { id: 'scout', label: 'Scout' }
  })
})

test('never applies about.json or counts it as a change', async () => {
  const { context, read } = await createComputer({ bots: [{ name: 'Planner' }] })
  const before = await read({ name: 'Planner', path: 'bot.json' })
  const item = textItem({ key: 'planner/about.json', content: '{"name":"Other"}' })
  assert.equal(botsPart.isSame?.({ key: item.key, here: '{"name":"Planner"}', repo: item.content }), true)
  assert.deepEqual(await applyItem({ part: botsPart, context, item }), [{ key: item.key, status: 'applied' }])
  assert.equal(await read({ name: 'Planner', path: 'bot.json' }), before)
})

test('keeps only names and clean URLs of tools', async () => {
  const { content } = await readTools([
    {
      name: 'tickets',
      url: `https://user:${CREDENTIAL}@mcp.acme.test/v1/mcp?key=${CREDENTIAL}#${CREDENTIAL}`,
      credential: CREDENTIAL,
      headers: { Authorization: CREDENTIAL }
    },
    { name: 'files', command: '/usr/bin/node', args: ['--token', CREDENTIAL], env: { TOKEN: CREDENTIAL } },
    { name: 'hidden', url: 'https://mcp.acme.test/s/a1b2c3d4e5f6a7b8c9d0e1f2a3b4/mcp' }
  ])
  assert.equal(
    content,
    toolsText([
      { name: 'files' },
      { name: 'hidden' },
      { name: 'tickets', url: 'https://mcp.acme.test/v1/mcp' }
    ])
  )
})

test('leaves out a tools file it cannot read and says so', async () => {
  for (const servers of [CREDENTIAL, [{ name: `bad ${CREDENTIAL}` }]]) {
    const { content, read } = await readTools(servers)
    assert.equal(content, undefined)
    assert.match(read.groups[0]?.note ?? '', /tools/)
  }
  assert.equal((await readTools([])).content, undefined)
})

test('turns every missing tool into its own to-do and leaves the tools file alone', async () => {
  const { context, read } = await createComputer({
    bots: [
      { name: 'QA Planner', files: toolsFile([{ name: 'tickets', url: 'https://mcp.acme.test/mcp?x=1' }]) }
    ]
  })
  const before = await read({ name: 'QA Planner', path: '.orca/bot-tools.json' })
  const key = (await botsPart.readLocal(context)).items.find((item) => item.key.endsWith('/tools.json'))?.key
  assert(key)
  const content = toolsText([
    { name: 'files' },
    { name: 'docs', url: `https://docs.acme.test/v1/mcp?key=${CREDENTIAL}` },
    { name: 'tickets', url: 'https://mcp.acme.test/mcp' }
  ])
  const outcomes = await applyItem({ part: botsPart, context, item: textItem({ key, content }) })
  assert.equal(JSON.stringify(outcomes).includes(CREDENTIAL), false)
  const todos = outcomes.map((outcome) => (outcome.status === 'needsYou' ? outcome.todo : null))
  const slug = key.split('/')[0]
  assert.deepEqual(
    todos.map((todo) => todo?.id),
    [`signInTool:${slug}:docs`, `signInTool:${slug}:files`]
  )
  assert.equal(
    todos[0]?.help,
    "Add it with orca bot tools add https://docs.acme.test/v1/mcp --name docs --bot 'QA Planner', then sign in."
  )
  assert.match(todos[1]?.help ?? '', /command/)
  assert.equal(await read({ name: 'QA Planner', path: '.orca/bot-tools.json' }), before)
})

test('treats the same tools as equal and joins different ones', () => {
  const key = 'planner/tools.json'
  const a = { name: 'a', url: 'https://a.acme.test/' }
  const b = { name: 'b' }
  const [onlyA, onlyB, both] = [toolsText([a]), toolsText([b]), toolsText([a, b])]
  const reversed = JSON.stringify({ tools: [b, a] })
  assert.equal(botsPart.isSame?.({ key, here: both, repo: reversed }), true)
  assert.equal(botsPart.isSame?.({ key, here: onlyA, repo: both }), false)
  assert.equal(botsPart.isSame?.({ key, here: both, repo: onlyA }), false)
  const moved = toolsText([{ ...a, url: 'https://other.test/' }])
  assert.equal(botsPart.merge?.({ key, here: onlyB, repo: onlyA }), both)
  assert.equal(botsPart.merge?.({ key, here: onlyA, repo: moved }), null)
  assert.equal(botsPart.merge?.({ key, here: onlyA, repo: 'nonsense' }), null)
  assert.equal(botsPart.merge?.({ key: 'planner/SOUL.md', here: 'a', repo: 'b' }), null)
  assert.equal(botsPart.describeChange({ key, direction: 'down', before: onlyA, after: both }), '+1')
})

test('refuses a tools list of another shape', async () => {
  const { context } = await createComputer({ bots: [{ name: 'Planner' }] })
  const lists = [
    [{ name: 'x; rm' }],
    [{ name: 'x', url: 'file:///etc/passwd' }],
    [{ name: 'x' }, { name: 'x' }]
  ]
  for (const tools of lists) {
    const [outcome] = await applyItem({ part: botsPart, context, item: toolsItem(tools) })
    assert.equal(outcome?.status, 'failed')
  }
})

test('syncs only an uploaded picture', async () => {
  const cases = [
    { record: UPLOAD, png: picture(), isSynced: true },
    { record: { avatar: 'mascot:A1' }, png: picture(), isSynced: false },
    { record: { avatar: null }, png: picture(), isSynced: false },
    { record: UPLOAD, png: picture({ side: 100 }), isSynced: false },
    { record: UPLOAD, png: Buffer.from('not a picture'), isSynced: false }
  ]
  for (const { record, png, isSynced } of cases) {
    const { context } = await createComputer({
      bots: [{ name: 'Planner', record, files: { 'avatar.png': png } }]
    })
    const item = (await botsPart.readLocal(context)).items.find(({ key }) => key === 'planner/avatar.png')
    assert.equal(item?.content, isSynced ? Buffer.from(png).toString('base64') : undefined)
    if (item) assert.equal(item.encoding, 'base64')
  }
})

test('asks for the picture to be added and shows the file in the repo', async () => {
  const { context } = await createComputer({ bots: [{ name: 'Planner' }] })
  const key = 'planner/avatar.png'
  const png = picture()
  const item = { key, label: key, content: Buffer.from(png).toString('base64'), encoding: 'base64' as const }
  const [outcome] = await applyItem({ part: botsPart, context, item })
  assert(outcome?.status === 'needsYou')
  assert.equal(outcome.todo.id, 'addPicture:planner')
  assert.equal(outcome.todo.kind, 'addPicture')
  assert.equal(outcome.todo.hasFile, true)
  assert.equal(await botsPart.localPath?.({ context, key }), null)
  const folder = join(context.home, '.gh44-orca-sync', 'repo', 'bots', 'planner')
  await writeFiles({ folder, files: { 'avatar.png': png } })
  assert.equal(await botsPart.localPath?.({ context, key }), join(folder, 'avatar.png'))
  assert.equal(botsPart.isSame?.({ key, here: 'a', repo: 'b' }), true)
  const [bad] = await applyItem({ part: botsPart, context, item: { ...item, content: 'AAAA' } })
  assert.equal(bad?.status, 'failed')
})

test('backs up only files it will write', async () => {
  const { context, homeOf } = await createComputer({
    bots: [{ name: 'Planner', files: { 'SOUL.md': 'x', ...toolsFile([]) } }]
  })
  const soul = join(homeOf('Planner'), 'SOUL.md')
  const keys = [
    'planner/about.json',
    'planner/SOUL.md',
    'planner/tools.json',
    'planner/avatar.png',
    'scout/SOUL.md'
  ]
  assert.deepEqual(await botsPart.backupPaths({ context, keys }), [soul])
  assert.equal(await botsPart.localPath?.({ context, key: 'planner/SOUL.md' }), soul)
  await writeFile(soul, Buffer.from([0xff, 0xfe, 0x00]))
  const read = await botsPart.readLocal(context)
  assert.equal(
    read.items.some(({ key }) => key === 'planner/SOUL.md'),
    false
  )
  assert.match(read.groups[0]?.note ?? '', /SOUL\.md/)
})

test('syncs an address only when no part of it could be a key', async () => {
  const clean = [
    'https://mcp.linear.app/mcp',
    'https://mcp.context7.com/mcp',
    'https://api.githubcopilot.com/mcp/',
    'http://localhost:3845/sse',
    'https://my-team.acme.test/api/v1.2/my_tools/mcp'
  ]
  const risky = [
    'https://acme.test/s/a1b2c3/mcp',
    'https://a8f3k2q9.acme.test/mcp',
    'https://acme.test/ab12-cd34-ef56/mcp',
    'https://acme.test/QmFzZVNpeHR5/mcp',
    'https://acme.test/qhxkzvbnwrtplmsd/mcp',
    'https://acme.test/123456789/mcp',
    'https://acme.test/bot%20one/mcp',
    'https://acme.test/@owner/mcp',
    "https://acme.test/a'b/mcp",
    'https://acme.test/$(id)/mcp',
    'https://acme.test/a&b/mcp',
    'https://acme.test/one-two-three-four-five-six/mcp',
    'https://10.0.0.12/mcp'
  ]
  const urls = [...clean, ...risky]
  const servers = urls.map((url, index) => ({ name: `t${String(index).padStart(2, '0')}`, url }))
  const { content } = await readTools(servers)
  const read: { tools: { url?: string }[] } = JSON.parse(content ?? '')
  assert.deepEqual(
    read.tools.map(({ url }) => url),
    [...clean, ...risky.map(() => undefined)]
  )
})

test('gives no command on Windows for a name cmd.exe can not quote', async () => {
  for (const [name, hasCommand] of [
    ['QA Planner', false],
    ['Planner', true]
  ] as const) {
    const { context } = await createComputer({ bots: [{ name }] })
    const key = `${toBotSlug(name)}/tools.json`
    const content = toolsText([{ name: 'docs', url: 'https://docs.acme.test/mcp' }, { name: 'files' }])
    const outcomes = await applyItem({
      part: botsPart,
      context: { ...context, platform: 'win32' },
      item: textItem({ key, content })
    })
    assert.equal(outcomes.length, 2)
    for (const outcome of outcomes) {
      assert(outcome.status === 'needsYou')
      assert.equal(outcome.todo.help.includes('orca bot tools add'), hasCommand)
      assert.equal(outcome.todo.help.includes("'"), false)
    }
  }
})

test('does not offer tools while the tools file here cannot be read', async () => {
  const { context } = await createComputer({ bots: [{ name: 'Planner', files: toolsFile('broken') }] })
  const blocked = await botsPart.findBlocked?.({ context, items: [toolsItem([{ name: 'docs' }])] })
  assert.equal(blocked?.get('planner/tools.json')?.id, 'leftOut:planner')
})
