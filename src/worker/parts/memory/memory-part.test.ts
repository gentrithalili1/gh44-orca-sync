import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { applyItem, createComputer, textItem } from '../bot-homes/bot-homes.test-fixture'
import { memoryPart } from './index'

const KEY = 'planner/MEMORY.md'
type Sides = { here: string; repo: string }
const merge = (sides: Sides) => memoryPart.merge?.({ key: KEY, ...sides })
const isSame = (sides: Sides) => memoryPart.isSame?.({ key: KEY, ...sides })

test('reads the memory and top-level notes, never the journal', async () => {
  const { context } = await createComputer({
    bots: [
      {
        name: 'Planner',
        files: {
          'MEMORY.md': '# Memory\n',
          'memory/deploys.md': 'd',
          'memory/notes.txt': 'journal-text',
          'memory/journal/2026-01.md': 'journal-text',
          'memory/other/x.md': 'journal-text'
        }
      }
    ]
  })
  const read = await memoryPart.readLocal(context)
  assert.deepEqual(
    read.items.map(({ key, label }) => [key, label]),
    [
      [KEY, 'Planner memory'],
      ['planner/topics/deploys.md', 'Planner note: deploys']
    ]
  )
  assert.equal(JSON.stringify(read).includes('journal-text'), false)
  assert.equal(memoryPart.isOnByDefault, false)
  for (const path of ['journal/2026-01.md', 'x', '.md']) {
    const item = textItem({ key: `planner/topics/${path}`, content: 'x' })
    const [outcome] = await applyItem({ part: memoryPart, context, item })
    assert.equal(outcome?.status, 'failed')
  }
})

test('writes notes into memory and only knows its own keys', async () => {
  const { context, read } = await createComputer({ bots: [{ name: 'Planner' }] })
  const item = textItem({ key: 'planner/topics/deploys.md', content: 'd\n' })
  assert.deepEqual(await applyItem({ part: memoryPart, context, item }), [
    { key: item.key, status: 'applied' }
  ])
  assert.equal(await read({ name: 'Planner', path: 'memory/deploys.md' }), 'd\n')
  assert.equal(memoryPart.merge?.({ key: item.key, here: 'a', repo: 'b' }), null)
  assert.equal(memoryPart.isSame?.({ key: item.key, here: 'a', repo: 'b' }), false)
})

test('keeps a fact the bot saved between the check and the write', async () => {
  const { context, homeOf, read } = await createComputer({
    bots: [{ name: 'Planner', files: { 'MEMORY.md': '- a\n' } }]
  })
  await writeFile(join(homeOf('Planner'), 'MEMORY.md'), '- a\n- just saved\n')
  await applyItem({ part: memoryPart, context, item: textItem({ key: KEY, content: '- a\n- repo\n' }) })
  assert.equal(await read({ name: 'Planner', path: 'MEMORY.md' }), '- a\n- repo\n- just saved\n')
})

test('merges new lines at the end of the matching heading', () => {
  assert.equal(
    merge({
      here: '# Memory\n\n- one\n\n## Deploys\n- freeze\n\n## People\n- Ana\n',
      repo: '# Memory\n\n- two\n- one\n\n## deploys\n- rollback\n- freeze\n'
    }),
    '# Memory\n\n- one\n- two\n\n## Deploys\n- freeze\n- rollback\n\n## People\n- Ana\n'
  )
})

test('adds a heading that is missing here at the end', () => {
  assert.equal(
    merge({ here: '# Memory\n- one\n', repo: '# Memory\n- one\n\n## Tools\n\n- x\n- y\n' }),
    '# Memory\n- one\n\n## Tools\n\n- x\n- y\n'
  )
  assert.equal(
    merge({ here: '# Memory\n## A\n- a\n\n## B\n- b\n', repo: '# Memory\n## A\n### Notes\n- n\n' }),
    '# Memory\n## A\n- a\n\n### Notes\n- n\n\n## B\n- b\n'
  )
})

test('keeps one title and one copy of a fact, whatever its date or source', () => {
  assert.equal(
    merge({
      here: '# Memory\n- 2026-01-02 Likes tea\n',
      repo: '# Notes\n- 2026-02-03: Likes  tea · from: Slack\n- Likes jam\n'
    }),
    '# Memory\n- 2026-01-02 Likes tea\n- Likes jam\n'
  )
  assert.equal(
    merge({ here: '# Memory\n\n## Old\n- a\n', repo: '# Memory\n- a\n' }),
    '# Memory\n- a\n\n## Old\n- a\n'
  )
  assert.equal(merge({ here: '# Memory\n- a\n', repo: '- b\n' }), '# Memory\n- a\n- b\n')
})

test('keeps code blocks whole and closes an open one before adding', () => {
  const block = '```sh\n# not a heading\n- run\n```'
  assert.equal(
    merge({ here: '# Memory\n- a\n', repo: `# Memory\n${block}\n- b\n` }),
    `# Memory\n- a\n${block}\n- b\n`
  )
  assert.equal(merge({ here: `# Memory\n${block}\n`, repo: `# Memory\n${block}\n` }), `# Memory\n${block}\n`)
  assert.equal(
    merge({ here: '# Memory\n- a\n```\nopen\n', repo: '# Memory\n- b\n' }),
    '# Memory\n- a\n```\nopen\n```\n- b\n'
  )
  assert.equal(
    merge({ here: '# Memory\n- a\n\n## B\n- b\n', repo: '# Memory\n```\nopen\n' }),
    '# Memory\n- a\n```\nopen\n```\n\n## B\n- b\n'
  )
})

test('settles on both computers and never flips', () => {
  const texts = [
    '# Memory\n\nIntro\n',
    '# Memory\n- a\n- b\n',
    '# Memory\n- b\n- a\n- c',
    '',
    '- x\n',
    '# T\r\n- a\r\n## B\r\n- z\r\n',
    '# Memory\n```\nopen\n',
    '# Memory\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## T\n| c | d |\n|---|---|\n',
    '## A\n- a\n# Late\n- q\n',
    '# Memory\n## A\n- ask\n## B\n- ask\n',
    '# Memory\n## B\n- ask\n- ask\n',
    '# Memory\n- Deploys\n  - ask\n- Mail\n  - ask\n  - wait\n',
    '# Memory\n- Mail\n  - wait\n\n## A\n- Deploys\n  - ask\n    - a\n'
  ]
  for (const here of texts) {
    assert.equal(merge({ here, repo: here }), here)
    for (const repo of texts) {
      const merged = merge({ here, repo })
      assert(typeof merged === 'string')
      assert.equal(merge({ here: merged, repo }), merged)
      assert.equal(merge({ here: merged, repo: here }), merged)
      assert(
        isSame({ here: merge({ here: repo, repo: merged }) ?? '', repo: merged }),
        JSON.stringify([here, repo])
      )
    }
  }
  assert.equal(isSame({ here: '# M\n- a\n- b\n', repo: '# M\n- b\n- a\n' }), true)
  assert.equal(isSame({ here: '# M\n- a\n', repo: '# M\n- a\n- b\n' }), false)
  assert.equal(merge({ here: '# T\r\n- a\r\n', repo: '# T\n- b\n' }), '# T\r\n- a\r\n- b\r\n')
})

test('keeps the same line under two headings or bullets', () => {
  const headings = '# Memory\n\n## Deploys\n- ask first\n\n## Mail\n- ask first\n'
  assert.equal(merge({ here: '# Memory\n', repo: headings }), headings)
  assert.equal(merge({ here: '# Memory\n\n## Deploys\n- ask first\n', repo: headings }), headings)
  const bullets = '# Memory\n- Deploys\n  - ask first\n- Mail\n  - ask first\n'
  assert.equal(merge({ here: '# Memory\n', repo: bullets }), bullets)
  assert.equal(merge({ here: '# Memory\n- Deploys\n  - ask first\n- Mail\n', repo: bullets }), bullets)
})

test('puts a new line under the bullet it belongs to', () => {
  assert.equal(
    merge({
      here: '# Memory\n- Deploys\n  - freeze\n- Mail\n  - wait\n',
      repo: '# Memory\n- Deploys\n  - rollback\n- Mail\n'
    }),
    '# Memory\n- Deploys\n  - freeze\n  - rollback\n- Mail\n  - wait\n'
  )
})

test('merges large files quickly', () => {
  const lines = Array.from({ length: 60_000 }, (_, index) => `  - fact ${index}`)
  const here = `# Memory\n- a\n${lines.join('\n')}\n`
  const repo = `# Memory\n- a\n${lines.toReversed().join('\n')}\n  - new\n`
  const startedAt = Date.now()
  assert.equal(merge({ here, repo }), `${here}  - new\n`)
  assert(Date.now() - startedAt < 2000)
})

test('keeps what is said of two clients apart', () => {
  const texts = {
    bulletA: '# Memory\n- Client A\n  - prefers email\n',
    bulletB: '# Memory\n- Client B\n  - prefers email\n',
    headingA: '# Client A\n## Contact\n- prefers email\n',
    headingB: '# Client A\n# Client B\n## Contact\n- prefers email\n'
  }
  assert.equal(
    merge({ here: texts.bulletA, repo: texts.bulletB }),
    '# Memory\n- Client A\n  - prefers email\n- Client B\n  - prefers email\n'
  )
  assert.equal(
    merge({ here: texts.headingA, repo: texts.headingB }),
    '# Client A\n## Contact\n- prefers email\n\n# Client B\n## Contact\n- prefers email\n'
  )
  assert.equal(isSame({ here: texts.bulletA, repo: texts.bulletB }), false)
})

test('settles for random files too', () => {
  let seed = 7
  const pick = (count: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) * count)
  }
  const lines = ['# T', '# U', '## A', '### A', '## B', '#### C', '- x', '- y', '  - x', '  - z', '    - x']
  lines.push('   text', 'text', '\t- y', '', '| a |', '  | a |', '```\n- x\n```', '---')
  const createText = (): string =>
    `${Array.from({ length: pick(9) }, () => lines[pick(lines.length)]).join('\n')}\n`
  for (let round = 0; round < 20_000; round += 1) {
    const [here, repo] = [createText(), createText()]
    const merged = merge({ here, repo }) ?? ''
    const detail = JSON.stringify({ here, repo, merged })
    assert.equal(merge({ here: merged, repo }), merged, detail)
    assert.equal(merge({ here: merged, repo: here }), merged, detail)
    assert(isSame({ here: merge({ here: repo, repo: merged }) ?? '', repo: merged }), detail)
    for (const line of `${here}${repo}`.split('\n'))
      assert(merged.includes(line.trim()) || line.startsWith('#'), detail)
  }
})

test('never merges or offers a memory in the repo that is not text', async () => {
  const bytes = Buffer.from([0x2d, 0x20, 0xff, 0xfe, 0x00])
  assert.equal(merge({ here: '- a\n', repo: bytes.toString('utf8') }), null)
  const { context, read } = await createComputer({
    bots: [{ name: 'Planner', files: { 'MEMORY.md': '- a\n' } }]
  })
  const item = { key: KEY, label: '', content: bytes.toString('base64'), encoding: 'base64' } as const
  const blocked = await memoryPart.findBlocked?.({ context, items: [item] })
  assert.equal(blocked?.get(KEY)?.id, 'leftOut:planner')
  const [outcome] = await applyItem({ part: memoryPart, context, item })
  assert.equal(outcome?.status, 'failed')
  assert.equal(await read({ name: 'Planner', path: 'MEMORY.md' }), '- a\n')
})
