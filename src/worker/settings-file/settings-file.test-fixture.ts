import { lstat, mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { RunParams, RunResult, SyncContext } from '../part'

const LOGIN_FILE = 'io.github.gentrithalili1.gh44-orca-sync.settings-file.plist'
export const SETTINGS =
  '{\n  // my font\n  "agents.defaultAgent": "claude",\n  "terminal.fontSize": 14, // big\n  "editor.fontSize": 13,\n}\n'
export const RAW_OUTPUT = 'raw launchctl output'
export const FAST = { waitMs: 250, pollMs: 10 }

export async function createSetup(
  params: {
    platform?: NodeJS.Platform
    settings?: string | null
    run?: (params: RunParams) => Partial<RunResult> | undefined
  } = {}
) {
  const home = await mkdtemp(join(tmpdir(), 'gh44-settings-'))
  const path = join(home, '.orca', 'settings.json')
  const agents = join(home, 'Library', 'LaunchAgents')
  await mkdir(join(home, '.orca'))
  const settings = params.settings === undefined ? SETTINGS : params.settings
  if (settings !== null) await writeFile(path, settings)
  const calls: string[] = []
  const saved = new Map<string, unknown>()
  let variable = ''
  const context: SyncContext = {
    home,
    platform: params.platform ?? 'darwin',
    hostId: 'host-1',
    run: async (call) => {
      calls.push([call.program, ...call.args].join(' '))
      const reply = params.run?.(call)
      if (reply) return { code: 0, stdout: '', stderr: '', ...reply }
      const [command, , value] = call.args
      if (command === 'setenv') variable = value ?? ''
      if (command === 'unsetenv') variable = ''
      return { code: 0, stdout: command === 'getenv' ? `${variable}\n` : '', stderr: '' }
    },
    store: {
      get: async (key) => saved.get(key),
      set: async ({ key, value }) => {
        saved.set(key, value)
      }
    },
    log: () => {}
  }
  return {
    home,
    path,
    agents,
    calls,
    saved,
    context,
    loginFile: join(agents, LOGIN_FILE),
    variable: () => variable,
    read: () => readFile(path, 'utf8')
  }
}

/** Waits for the file to change, as Orca does, then writes what `edit` returns. */
export async function reactOnce(params: { path: string; edit: (text: string) => string }): Promise<string> {
  const before = await readFile(params.path, 'utf8')
  for (let count = 0; count < 500; count++) {
    const text = await readFile(params.path, 'utf8')
    if (text !== before) {
      await writeFile(`${params.path}.orca`, params.edit(text))
      await rename(`${params.path}.orca`, params.path)
      return text
    }
    await delay(2)
  }
  throw new Error('The file never changed')
}

/** The panel only gets the message, so the code has to lead it. */
export const startsWith =
  (prefix: string) =>
  (error: unknown): boolean =>
    error instanceof Error && error.message.startsWith(prefix) && !/raw|disk full|EACCES/.test(error.message)

export const renameBack = (text: string): string => text.replace('terminalFontSize', 'terminal.fontSize')
export const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )
