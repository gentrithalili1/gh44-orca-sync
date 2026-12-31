import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { assert, test } from 'orca/testing'

import { getGitConfig } from '../repo/clone'
import { runProgram } from './create-sync-context'
import { findProgram } from './find-program'

async function createFolder(): Promise<string> {
  return mkdtemp(join(tmpdir(), "gh44 it's "))
}

async function writeScript({
  folder,
  name,
  body
}: {
  folder: string
  name: string
  body: string
}): Promise<string> {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, name), `#!/bin/sh\n${body}\n`)
  await chmod(join(folder, name), 0o755)
  return join(folder, name)
}

/** Runs with other environment variables and puts the old ones back. */
async function withEnv<T>({ env, run }: { env: Record<string, string>; run: () => Promise<T> }): Promise<T> {
  const before = { ...process.env }
  Object.assign(process.env, env)
  try {
    return await run()
  } finally {
    for (const name of Object.keys(env)) delete process.env[name]
    Object.assign(process.env, before)
  }
}

test('looks on PATH first, then in the usual folders, and never in a relative one', async () => {
  const root = await createFolder()
  const first = await writeScript({ folder: join(root, 'first'), name: 'gh', body: '' })
  const extra = await writeScript({ folder: join(root, 'extra'), name: 'gh', body: '' })
  const find = (path: string): Promise<string | null> =>
    withEnv({
      env: { PATH: path },
      run: () =>
        findProgram({ program: 'gh', home: root, platform: 'darwin', extraFolders: [join(root, 'extra')] })
    })
  assert.equal(await find(join(root, 'first')), first)
  assert.equal(await find('/usr/nothing:.'), extra)
})

test('uses the orca command Orca names', async () => {
  const root = await createFolder()
  const named = await writeScript({ folder: root, name: 'orca-dev', body: '' })
  const path = await withEnv({
    env: { ORCA_CLI_COMMAND: named },
    run: () => findProgram({ program: 'orca', home: root, platform: 'darwin', extraFolders: [] })
  })
  assert.equal(path, named)
})

test('a run answers with the code, passes arguments as they are, and ends at its time limit', async () => {
  const root = await createFolder()
  const folder = join(root, 'bin')
  await writeScript({
    folder,
    name: 'gh',
    body: 'if [ "$1" = slow ]; then exec sleep 20; fi; printf %s "$1"; exit 3'
  })
  const run = (args: string[]): ReturnType<typeof runProgram> =>
    runProgram({ program: 'gh', args, timeoutMs: 1_500, home: root, platform: process.platform })
  await withEnv({
    env: { PATH: `${folder}:${process.env.PATH}` },
    run: async () => {
      assert.deepEqual(await run(['$(whoami); x']), { code: 3, stdout: '$(whoami); x', stderr: '' })
      const start = Date.now()
      assert.equal((await run(['slow'])).stderr, 'gh took too long')
      assert(Date.now() - start < 10_000)
    }
  })
})

test('git asks only gh for the sign-in, also from a path with spaces and quotes', async () => {
  const root = await createFolder()
  const ghPath = await writeScript({
    folder: root,
    name: 'gh',
    body: 'printf "username=%s\\npassword=stand-in\\n" "$3"'
  })
  await writeFile(
    join(root, '.gitconfig'),
    '[credential]\n\thelper = "!exit 1"\n[credential "https://github.com"]\n\thelper = "!echo username=wrong; echo password=wrong; #"\n'
  )
  const output = execFileSync('git', [...getGitConfig({ login: 'acme', ghPath }), 'credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    env: { PATH: process.env.PATH, HOME: root, GIT_TERMINAL_PROMPT: '0' }
  })
  assert.match(output.toString(), /username=get\npassword=stand-in/)
})
