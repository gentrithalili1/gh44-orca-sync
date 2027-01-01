import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { findSecret, findSecretInBytes, isSafeRepoPath, resolveInside, writeFileAtomic } from './index'

const RANDOM = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'

// Built from pieces, so no scanner takes this file for a leak.
const SECRETS = {
  github: ['ghp', RANDOM].join('_'),
  githubFine: ['github', 'pat', RANDOM].join('_'),
  gitlab: ['glpat', RANDOM.slice(0, 20)].join('-'),
  openai: ['sk', 'proj', RANDOM].join('-'),
  anthropic: ['sk', 'ant', 'api03', RANDOM].join('-'),
  slack: ['xoxb', '123456789012', RANDOM].join('-'),
  aws: ['AKIA', 'ABCDEFGH12345678'].join(''),
  google: ['AIza', RANDOM.slice(0, 35)].join(''),
  stripe: ['sk', 'live', RANDOM].join('_'),
  npm: ['npm', RANDOM].join('_'),
  jwt: [`eyJ${RANDOM}`, `eyJ${RANDOM}`, RANDOM].join('.'),
  privateKey: ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' '),
  bearer: `Authorization: Bearer ${RANDOM}`,
  longScheme: `${'x'.repeat(60)}://person:${RANDOM.slice(0, 8)}@example.com/x`,
  url: `https://person:${RANDOM.slice(0, 8)}@example.com/x`,
  apiKey: `api_key = "${RANDOM}"`,
  json: `{"clientSecret": "${RANDOM}"}`,
  env: `DB_PASSWORD=${RANDOM}`,
  password: `password: "hunter2hunter2"`,
  linear: ['lin', 'api', RANDOM].join('_'),
  huggingFace: ['hf', RANDOM].join('_'),
  sendGrid: ['SG', RANDOM.slice(0, 22), RANDOM].join('.'),
  telegram: ['123456789', `${RANDOM.slice(0, 35)}`].join(':'),
  basicHeader: `Authorization: Basic ${Buffer.from('person:hunter2').toString('base64')}`,
  basicJson: `{"Authorization": "Basic ${Buffer.from('person:hunter2').toString('base64')}"}`,
  bearerJson: `{"authorization":"Bearer ${RANDOM}"}`,
  discord: ['https://discord.com/api', 'webhooks', '123456789012345678', RANDOM].join('/'),
  slackHook: ['https://hooks.slack.com', 'services', 'T0AAAAAAA', 'B0AAAAAAA', RANDOM].join('/'),
  query: `https://example.com/x?a=1&key=${RANDOM.slice(0, 16)}`,
  querySignature: `https://example.com/x?sig=${RANDOM}`,
  envKey: `STRIPE_KEY=${RANDOM}`,
  envPass: 'SMTP_PASS=hunter2hunter2',
  camelKey: `"serviceKey": "${RANDOM}"`,
  quotedName: `'DB_CREDENTIALS' : '${RANDOM}'`,
  exported: `export NPM_TOKEN='${RANDOM}'`,
  escaped: String.raw`{\"token\": \"${RANDOM}\"}`,
  dollar: 'password: "$ecretPassw0rd"',
  dollarBare: 'DB_PASSWORD=$uper5ecret99',
  star: 'password: "*hunter2hunter2"',
  symbols: 'password: "Tr@ub-dor&zebra"'
}

const NEXT_LINE = [
  `API_KEY:\n  ${RANDOM}`,
  `password: |\n  hunter2hunter2`,
  `"token":\n    "${RANDOM}"`,
  `## Api key\n${RANDOM}`
]

test('finds every kind of secret, with its line', () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    assert.deepEqual(findSecret({ content: `# Notes\n\nuse ${secret} here` }), { line: 3 }, name)
  }
})

test('finds a value on the line after its name', () => {
  for (const content of NEXT_LINE) assert.deepEqual(findSecret({ content }), { line: 2 }, content)
})

test('finds a secret in text saved as UTF-16, and leaves pictures alone', () => {
  const text = `# Notes\nservice password: "hunter2hunter2"`
  const little = Buffer.from(`\uFEFF${text}`, 'utf16le')
  assert.deepEqual(findSecretInBytes(little), { line: 2 })
  assert.deepEqual(findSecretInBytes(Buffer.from(little).swap16()), { line: 2 })
  assert.deepEqual(findSecretInBytes(Buffer.from(text, 'utf16le')), { line: 2 })
  const picture = Buffer.from(Array.from({ length: 50_000 }, (_, index) => (index * 7919) % 256))
  assert.equal(findSecretInBytes(picture), null)
})

test('stays fast on lines made to be slow', () => {
  const long = ['a.a.a.', '-eyJ', 'sk-']
  const others =
    '.eyJaaaaaaaa|eyJaaaaaaaa.|hf_|xoxb-|SG.|1|-----BEGIN A |https://|://a:|user:a|token|token=|token="|token=a.b|token=a-|key: |password |password:\n|bearer |basic aaaaaaaa|?a|$| |a\n'.split(
      '|'
    )
  const lines = [
    ...long.map((piece) => ({ piece, size: 1_000_000 })),
    ...others.map((piece) => ({ piece, size: 200_000 }))
  ].map(({ piece, size }) => piece.repeat(Math.ceil(size / piece.length)))
  const start = performance.now()
  for (const content of lines) findSecret({ content })
  const total = performance.now() - start
  assert(total < 1_000, `took ${Math.round(total)} ms`)
})

test('leaves ordinary text alone', () => {
  const lines = [
    'Never print a token, password or secret in chat.',
    'token: use the one from the keychain',
    'The secret: write short sentences.',
    'Set api_key to $API_KEY or ${API_KEY}.',
    'password: "<your password>"',
    'const token = process.env.GITHUB_TOKEN',
    'max_tokens: 200000',
    'tokenizer: "cl100k_base"',
    'See https://example.com/docs:latest and git@github.com:acme/repo.git',
    'commit 752df01aa9b1c0e4f5a6b7c8d9e0f1a2b3c4d5e6',
    'Bearer tokens expire after an hour.',
    'secret: "op://vault/item/field"',
    'terminal.fontFamily: "JetBrains Mono"',
    'API key:\nSee the wiki page.',
    'Which token?\nThe one from the vault.',
    'password:\n  type: string',
    'The key\n- first\n- second',
    'sk-learn and task-force are fine',
    'Access key: "Cmd+Shift+4"',
    'access key: Cmd+Shift+F12',
    'Pass: scripts/check-2024.sh',
    'token: src/auth/token-v2.test.ts',
    'token: 2024-10-12T10:00:00Z',
    'API key: expires-2025-01-31',
    'export TOKEN=$TOKEN',
    'curl -H "Authorization: Bearer ${API_TOKEN}" https://example.com',
    'curl -H "Authorization: Bearer $API_TOKEN" https://example.com',
    'Authorization: Basic authentication is off',
    'Use basic information from the page.',
    'password: "********"',
    'PASSWORD=${DB_PASSWORD}',
    'token = "$NPM_TOKEN"',
    'secret: {{ vault_secret_v2 }}',
    '"key": "terminal.fontSize2"',
    '"hotkey": "Mod+Shift+Digit1"',
    '"common:tab.key": ["Mod+Shift+1"]',
    'cacheKey: "user-settings-v2"',
    'primaryKey: "user_id"',
    'const token = getToken(user1)',
    'const key = useKey(id2)',
    'token: config.auth.v2token',
    'password: string',
    'The key: press it twice.',
    'https://example.com/list?sortKey=created_at&page=2',
    'https://example.com/search?key=name',
    'monkey: "banana split 2"',
    'bypass: true',
    '123456789:30',
    '14:30:15',
    'hf_model and lin_api are names',
    'discord.com/api/webhooks',
    '"tokenLimit": "200k"'
  ]
  for (const line of lines) assert.equal(findSecret({ content: line }), null, line)
})

test('gives the line of the whole file for one value of it', () => {
  const source = `{\n  "a": 1,\n  "b": "${SECRETS.github}"\n}`
  assert.deepEqual(findSecret({ content: `"${SECRETS.github}"`, source }), { line: 3 })
})

test('refuses repo paths that could leave their folder', () => {
  for (const path of ['planner/SOUL.md', 'planner/topics/über uns.md', 'a/..b/c', '.gitignore']) {
    assert.equal(isSafeRepoPath(path), true, path)
  }
  const unsafe = [
    '',
    '/etc/x',
    '../x',
    'a/../b',
    'a/./b',
    'a//b',
    'a/',
    'a\\b',
    'C:/x',
    'a\0b',
    'a\nb',
    '.git/config',
    'a/.GIT/x',
    'git~1/x'
  ]
  for (const path of unsafe) assert.equal(isSafeRepoPath(path), false, JSON.stringify(path))
})

test('refuses a path that goes through a link', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gh44-safety-'))
  await mkdir(join(root, 'real'))
  await symlink('/tmp', join(root, 'linked'))
  assert.equal(await resolveInside({ root, path: 'real/new.md' }), join(root, 'real', 'new.md'))
  await assert.rejects(resolveInside({ root, path: 'linked/x.md' }))
  await assert.rejects(resolveInside({ root, path: 'linked' }))
})

test('does not write over a file that changed meanwhile', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'gh44-safety-')), 'a.json')
  await writeFile(path, 'new')
  assert.equal(await writeFileAtomic({ path, data: 'mine', mode: 0o600, expected: 'old' }), false)
  assert.equal(await writeFileAtomic({ path, data: 'mine', mode: 0o600, expected: null }), false)
  assert.equal(await readFile(path, 'utf8'), 'new')
  assert.equal(await writeFileAtomic({ path, data: 'mine', mode: 0o600, expected: 'new' }), true)
  assert.equal(await readFile(path, 'utf8'), 'mine')
})
