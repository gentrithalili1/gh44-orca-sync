import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type GithubRepo = {
  isPrivate: boolean
  visibility: string
  hasPages?: boolean
  /** The name GitHub answers with, after a rename or in its own spelling. */
  fullName?: string
}

/** What the stand-in gh answers from; tests change it between requests. */
export type GithubState = {
  login: string
  isSignedIn: boolean
  isOffline: boolean
  /** Set: every question about a repo fails with this HTTP code. */
  repoError: number | null
  repos: Record<string, GithubRepo>
  /** Set: `gh auth status` fails because of a second account, while the active one works. */
  hasExpiredAccount: boolean
  /** Runs once, right before the answer to the repo question after `callsLeft` others. */
  surprise: { callsLeft: number; gitArgs?: string[]; makePublic?: string } | null
}

const GH_SCRIPT = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs')
const { join } = require('node:path')
const root = process.env.GH44_TEST_GITHUB
const statePath = join(root, 'state.json')
const args = process.argv.slice(2)
const load = () => JSON.parse(readFileSync(statePath, 'utf8'))
const save = (state) => writeFileSync(statePath, JSON.stringify(state))
const fail = (text) => { process.stderr.write(text); process.exit(1) }
appendFileSync(join(root, 'gh.log'), JSON.stringify(args) + '\\n')
const state = load()
if (state.isOffline) fail('error connecting to api.github.com')
if (args[0] === 'auth') {
  if (args[1] === 'git-credential') { process.stdout.write('username=stand-in\\npassword=stand-in\\n'); process.exit(0) }
  if (state.hasExpiredAccount) fail('The token in keyring is invalid.')
  if (!state.isSignedIn) fail('You are not logged into any GitHub hosts.')
  process.exit(0)
}
if (!state.isSignedIn) fail('To get started with GitHub CLI, please run: gh auth login')
if (args[0] === 'api' && args[1] === 'user') { process.stdout.write(JSON.stringify({ login: state.login, email: 'person@example.com' })); process.exit(0) }
const gitDir = (name) => join(root, 'repos', name + '.git')
if (args[0] === 'api') {
  const [, owner, name, ...rest] = args[1].split('/')
  const fullName = owner + '/' + name
  if (state.repoError) fail('gh: Server Error (HTTP ' + state.repoError + ')')
  if (rest.length > 0) {
    if (!state.repos[fullName]) fail('gh: Not Found (HTTP 404)')
    try {
      if (rest.length === 1) {
        const names = execFileSync('git', ['--git-dir', gitDir(fullName), 'ls-tree', '--name-only', 'main'], { stdio: ['ignore', 'pipe', 'ignore'] })
        process.stdout.write(JSON.stringify(names.toString().trim().split('\\n').map((name) => ({ name }))))
        process.exit(0)
      }
      const content = execFileSync('git', ['--git-dir', gitDir(fullName), 'show', 'main:' + rest.slice(1).join('/')], { stdio: ['ignore', 'pipe', 'ignore'] })
      process.stdout.write(JSON.stringify({ content: content.toString('base64') }))
      process.exit(0)
    } catch { fail('gh: Not Found (HTTP 404)') }
  }
  if (state.surprise) {
    if (state.surprise.callsLeft > 0) state.surprise.callsLeft -= 1
    else {
      if (state.surprise.gitArgs) execFileSync('git', state.surprise.gitArgs, { stdio: 'ignore' })
      if (state.surprise.makePublic) state.repos[state.surprise.makePublic] = { isPrivate: false, visibility: 'public' }
      state.surprise = null
    }
    save(state)
  }
  const repo = state.repos[fullName]
  if (!repo) fail('gh: Not Found (HTTP 404)')
  process.stdout.write(JSON.stringify({ full_name: repo.fullName ?? fullName, has_pages: repo.hasPages ?? false, private: repo.isPrivate, visibility: repo.visibility, default_branch: 'main' }))
  process.exit(0)
}
if (args[0] === 'repo' && args[1] === 'create') {
  const fullName = args[2]
  if (state.repos[fullName]) fail('GraphQL: Name already exists on this account (createRepository)')
  const isPrivate = args.includes('--private')
  state.repos[fullName] = { isPrivate, visibility: isPrivate ? 'private' : 'public' }
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', gitDir(fullName)], { stdio: 'ignore' })
  save(state)
  process.exit(0)
}
fail('unexpected: ' + args.join(' '))
`

/** Answers from `~/orca-stand-in.json`; without that file there are no plugins and no bots. */
const ORCA_SCRIPT = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const args = process.argv.slice(2)
appendFileSync(join(process.env.GH44_TEST_GITHUB, 'orca.log'), JSON.stringify(args) + '\\n')
const path = join(process.env.HOME, 'orca-stand-in.json')
const state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { plugins: [], bots: [], catalog: [] }
const answer = (body) => process.stdout.write(JSON.stringify({ id: 'stand-in', ...body }))
if (args[0] === 'plugin' && args[1] === 'install') {
  const plugin = state.catalog.find(({ pluginKey }) => pluginKey === args[2])
  if (!plugin) {
    answer({ ok: false, error: { code: 'plugin_not_found', message: 'Not found.' } })
    process.exit(1)
  }
  if (plugin.execution !== 'data') {
    answer({ ok: false, error: { code: 'approval_required', message: 'Needs approval.', data: { pluginKey: args[2] } } })
    process.exit(3)
  }
  writeFileSync(path, JSON.stringify({ ...state, plugins: [...state.plugins, plugin] }))
  answer({ ok: true, result: { pluginKey: args[2] } })
} else answer({ ok: true, result: { plugins: state.plugins, bots: state.bots, unreachable: [] } })
`

const RECORD_SCRIPT = `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const { basename, join } = require('node:path')
const call = [basename(process.argv[1]), ...process.argv.slice(2)]
appendFileSync(join(process.env.GH44_TEST_GITHUB, 'programs.log'), JSON.stringify(call) + '\\n')
`

/** Programs that come first on PATH, so no test reaches the real ones. */
export async function writeStandIns(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  const scripts = {
    gh: GH_SCRIPT,
    orca: ORCA_SCRIPT,
    open: RECORD_SCRIPT,
    'xdg-open': RECORD_SCRIPT,
    launchctl: RECORD_SCRIPT
  }
  for (const [name, script] of Object.entries(scripts)) {
    await writeFile(join(folder, name), script)
    await chmod(join(folder, name), 0o755)
  }
}
