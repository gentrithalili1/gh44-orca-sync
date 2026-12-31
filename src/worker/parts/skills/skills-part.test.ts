import { chmod, readdir, stat, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { applyItem, createComputer, textItem } from '../bot-homes/bot-homes.test-fixture'
import { skillsPart } from './index'

const EXECUTABLE = 0o111

test('reads regular files of skills only', async () => {
  const binary = Buffer.from([0, 1, 2, 255])
  const { context, homeOf } = await createComputer({
    bots: [
      {
        name: 'Planner',
        files: {
          'skills/triage/SKILL.md': '# Triage\n',
          'skills/triage/assets/logo.bin': binary,
          'skills/triage/.DS_Store': 'x',
          'skills/triage/.git/config': 'x',
          'skills/triage/huge.txt': 'x'.repeat(1024 * 1024 + 1),
          'skills/README.md': 'loose',
          '.claude/skills/other/SKILL.md': 'x',
          '.agents/skills/other/SKILL.md': 'x'
        }
      }
    ]
  })
  await symlink('/etc', join(homeOf('Planner'), 'skills', 'linked'))
  const read = await skillsPart.readLocal(context)
  assert.deepEqual(
    read.items.map(({ key, label, encoding, content }) => ({ key, label, encoding, content })),
    [
      {
        key: 'planner/triage/SKILL.md',
        label: 'Planner skill: triage (SKILL.md)',
        encoding: 'utf8',
        content: '# Triage\n'
      },
      {
        key: 'planner/triage/assets/logo.bin',
        label: 'Planner skill: triage (assets/logo.bin)',
        encoding: 'base64',
        content: binary.toString('base64')
      }
    ]
  )
  assert.equal(read.groups[0]?.note, 'Left out: 1 link, 1 file over 1 MB.')
  assert.equal(skillsPart.isOnByDefault, false)
})

test('stops at 200 files per bot', async () => {
  const names = Array.from(
    { length: 203 },
    (_, index) => `skills/triage/${String(index).padStart(3, '0')}.md`
  )
  const { context } = await createComputer({
    bots: [{ name: 'Planner', files: Object.fromEntries(names.map((name) => [name, 'x'])) }]
  })
  const read = await skillsPart.readLocal(context)
  assert.equal(read.items.length, 200)
  assert.equal(read.groups[0]?.note, 'Only the first 200 files sync.')
  // A file that is left out here is never offered or overwritten.
  const items = ['202', '000', 'new'].map((name) =>
    textItem({ key: `planner/triage/${name}.md`, content: 'x' })
  )
  assert.deepEqual(
    [...((await skillsPart.findBlocked?.({ context, items })) ?? [])].map(([key]) => key),
    ['planner/triage/202.md']
  )
  const [outcome] = await applyItem({
    part: skillsPart,
    context,
    item: textItem({ key: 'planner/triage/202.md', content: 'new' })
  })
  assert.equal(outcome?.status, 'failed')
})

test('writes skills atomically, keeps the executable bit and adds none', async () => {
  const { context, homeOf, read } = await createComputer({
    bots: [{ name: 'Planner', files: { 'skills/triage/run.sh': '#!/bin/sh\n' } }]
  })
  const folder = join(homeOf('Planner'), 'skills', 'triage')
  await chmod(join(folder, 'run.sh'), 0o755)
  const content = '#!/bin/sh\necho hi\n'
  await applyItem({ part: skillsPart, context, item: textItem({ key: 'planner/triage/run.sh', content }) })
  await applyItem({ part: skillsPart, context, item: textItem({ key: 'planner/triage/new.sh', content }) })
  await applyItem({
    part: skillsPart,
    context,
    item: { key: 'planner/draw/a/b.bin', label: '', content: 'AAH/', encoding: 'base64' }
  })
  assert.equal(await read({ name: 'Planner', path: 'skills/triage/run.sh' }), content)
  assert.equal((await stat(join(folder, 'run.sh'))).mode & EXECUTABLE, EXECUTABLE)
  assert.equal((await stat(join(folder, 'new.sh'))).mode & EXECUTABLE, 0)
  assert.equal((await stat(join(homeOf('Planner'), 'skills/draw/a/b.bin'))).size, 3)
  assert.deepEqual((await readdir(folder)).toSorted(), ['new.sh', 'run.sh'])
  const change = { key: 'planner/triage/new.sh', direction: 'down', before: null, after: content } as const
  assert.equal(skillsPart.describeChange(change), 'new, not executable')
  assert.equal(skillsPart.describeChange({ ...change, direction: 'up' }), 'new')
  assert.equal(skillsPart.describeChange({ ...change, before: '#!/bin/sh\n' }), '+1')
  assert.equal(skillsPart.describeChange({ ...change, after: 'text' }), 'new')
  assert.deepEqual(
    await skillsPart.backupPaths({ context, keys: ['planner/triage/run.sh', 'planner/triage/none'] }),
    [join(folder, 'run.sh')]
  )
})

test('refuses a file over 1 MB from the repo', async () => {
  const { context } = await createComputer({ bots: [{ name: 'Planner' }] })
  const item = textItem({ key: 'planner/triage/SKILL.md', content: 'x'.repeat(1024 * 1024 + 1) })
  const [outcome] = await applyItem({ part: skillsPart, context, item })
  assert.equal(outcome?.status, 'failed')
})

test('leaves out files that hold keys, both ways', async () => {
  const names = ['.env', '.env.local', 'server.pem', 'SERVER.KEY', 'id_ed25519', 'id_rsa.pub']
  const files = Object.fromEntries(names.map((name) => [`skills/triage/${name}`, 'hidden']))
  const { context } = await createComputer({
    bots: [{ name: 'Planner', files: { ...files, 'skills/triage/id_map.md': 'x' } }]
  })
  const read = await skillsPart.readLocal(context)
  assert.deepEqual(
    read.items.map(({ key }) => key),
    ['planner/triage/id_map.md']
  )
  assert.equal(read.groups[0]?.note, 'Left out: 6 files that can hold keys.')
  for (const name of names) {
    const key = `planner/triage/${name}`
    assert.equal(skillsPart.isKnownRepoItem?.({ key, content: 'x' }), false)
    const [outcome] = await applyItem({ part: skillsPart, context, item: textItem({ key, content: 'x' }) })
    assert.equal(outcome?.status, 'failed')
  }
})
