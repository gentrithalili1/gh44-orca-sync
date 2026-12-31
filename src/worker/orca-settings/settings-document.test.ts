import { assert, test } from 'orca/testing'

import { editSettingsDocument, readSettingsDocument, renameSettingsKey } from './index'

function edit({ raw, ...edits }: { raw: string; [key: string]: unknown }): string {
  return editSettingsDocument({ raw, edits: new Map(Object.entries(edits)) })
}

test('reads comments, trailing commas and nested values', () => {
  const text = '\uFEFF// top\n{ "a": 1, /* b */ "b": [true, null, {"c": "x\\"//y",},], }\n// end'
  assert.deepEqual(readSettingsDocument(text), {
    status: 'ok',
    values: new Map<string, unknown>([
      ['a', 1],
      ['b', [true, null, { c: 'x"//y' }]]
    ])
  })
})

test('says on which line a mistake is', () => {
  const texts = [
    '{\n"a": 1\n"b": 2 }',
    '{\n\n"a": nope }',
    '{ "a": 1 }\n\nx',
    '{\n"a": 1,\n"a": 2 }',
    '\n\n[1]',
    '{\n"x": 1,\n"a'
  ]
  for (const text of texts) assert.deepEqual(readSettingsDocument(text), { status: 'invalid', line: 3 }, text)
})

test('changes, adds and removes keys and keeps everything else', () => {
  assert.equal(
    edit({ raw: '{\n  "a": 1, // one\n  "b": 2\n}\n', a: 5 }),
    '{\n  "a": 5, // one\n  "b": 2\n}\n'
  )
  assert.equal(edit({ raw: '{\n\t"a": 1 // one\n}\n', b: 'x' }), '{\n\t"a": 1, // one\n\t"b": "x"\n}\n')
  assert.equal(edit({ raw: '{\r\n  "a": 1,\r\n}\r\n', b: 2 }), '{\r\n  "a": 1,\r\n  "b": 2,\r\n}\r\n')
  assert.equal(edit({ raw: '{}\n', a: 1, b: 2 }), '{\n  "a": 1,\n  "b": 2\n}\n')
  assert.equal(edit({ raw: '{\n  // only this\n}', a: 1 }), '{\n  // only this\n  "a": 1\n}')
  assert.equal(
    edit({ raw: '{\n  "a": 1,\n  // note\n  "b": 2\n}\n', b: undefined }),
    '{\n  "a": 1\n  // note\n}\n'
  )
  assert.equal(edit({ raw: '{\n  "a": 1,\n  "b": 2\n}\n', a: undefined }), '{\n  "b": 2\n}\n')
  assert.equal(edit({ raw: '{ "a": 1 }', a: undefined }), '{  }')
  assert.equal(edit({ raw: '{ "a": 1 }', b: undefined }), '{ "a": 1 }')
})

test('renames a key where it stands', () => {
  const raw = '\uFEFF{\r\n  // one\r\n  "a" : 1, // "a"\r\n  "b": "a",\r\n}\r\n'
  assert.equal(renameSettingsKey({ raw, from: 'a', to: 'c' }), raw.replace('"a" :', '"c" :'))
  assert.equal(renameSettingsKey({ raw, from: 'a', to: 'b' }), null)
  assert.equal(renameSettingsKey({ raw, from: 'x', to: 'y' }), null)
  assert.equal(renameSettingsKey({ raw: '{ "a": ', from: 'a', to: 'b' }), null)
})
