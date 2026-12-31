import { assert, test } from 'orca/testing'

import type { Value } from '../repo'
import { createView } from './change-view'

const toValue = (content: string): Value => ({ content, encoding: 'utf8' })

type Sides = { before: string | null; after: string | null; storage?: 'json' | 'files' }

function view({ before, after, storage = 'files' }: Sides) {
  return createView({
    target: 'here',
    key: 'k',
    storage,
    before: before === null ? null : toValue(before),
    after: after === null ? null : toValue(after)
  })
}

const toText = ({ lines }: ReturnType<typeof view>): string[] =>
  lines.map(({ kind, text }) => `${kind === 'added' ? '+' : '-'}${text}`)

test('shows only the lines that differ, removed ones first', () => {
  assert.deepEqual(toText(view({ before: 'a\nb\nc\nd', after: 'a\nx\nc\ny\nd' })), ['-b', '+x', '+y'])
  assert.deepEqual(toText(view({ before: null, after: 'a\nb' })), ['+a', '+b'])
  assert.deepEqual(toText(view({ before: 'a', after: null })), ['-a'])
  assert.deepEqual(toText(view({ before: 'a\nb', after: 'b\na' })).toSorted(), ['+a', '-a'])
})

test('prints a JSON value over several lines', () => {
  const lines = toText(view({ storage: 'json', before: '["F1"]', after: '["F1","F2"]' }))
  assert.deepEqual(lines, ['-  "F1"', '+  "F1",', '+  "F2"'])
  assert.deepEqual(toText(view({ storage: 'json', before: '13', after: '"x"' })), ['-13', '+"x"'])
})

test('caps the lines and says how many are left out', () => {
  const after = Array.from({ length: 1_000 }, (_, index) => `line ${index}`).join('\n')
  const { lines, hiddenCount } = view({ before: null, after })
  assert.deepEqual([lines.length, hiddenCount], [400, 600])
})

test('a very long rewrite still ends quickly and shows both sides', () => {
  const toLines = (name: string): string =>
    Array.from({ length: 40_000 }, (_, index) => `${name} ${index}`).join('\n')
  const start = performance.now()
  const { lines, hiddenCount } = view({ before: toLines('a'), after: toLines('b') })
  assert.equal(lines.length + hiddenCount, 80_000)
  assert(performance.now() - start < 1_000)
})

test('pictures and secrets get a note and no lines', () => {
  const picture = createView({
    target: 'repo',
    key: 'avatar.png',
    storage: 'files',
    before: null,
    after: { content: Buffer.alloc(3_000, 200).toString('base64'), encoding: 'base64' }
  })
  assert.deepEqual([picture.lines, picture.hiddenCount], [[], 0])
  assert.match(picture.note ?? '', /3 KB/)
  const secret = ['ghp', 'a1B2c3D4e5'.repeat(4)].join('_')
  const hidden = view({ before: `x ${secret}`, after: 'x' })
  assert.deepEqual([hidden.lines, hidden.note], [[], 'Hidden, it looks like a secret'])
})

test('hidden characters are made visible', () => {
  assert.deepEqual(toText(view({ before: null, after: 'safe\u202Etxt\u0007' })), ['+safe[U+202E]txt[U+0007]'])
})

test('a very long line is split, so nothing in it is left out', () => {
  const { lines, hiddenCount } = view({ before: null, after: `${'a '.repeat(500)}end` })
  assert.deepEqual([lines.length, hiddenCount, lines.at(-1)?.text.endsWith('end')], [4, 0, true])
})

test('says so when only line breaks differ', () => {
  assert.equal(view({ before: 'a', after: 'a\n' }).note, 'Only line breaks differ')
})
