import { execFile } from 'node:child_process'
import { homedir } from 'node:os'

import type { OrcaWorkerApi } from 'orca/worker'

import type { RunParams, RunResult, SyncContext } from '../part'
import { findProgram, type Program } from './find-program'

/** What a shell answers for a program that isn't there. */
export const PROGRAM_MISSING_CODE = 127
const FAILED_CODE = 1
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
/** Each program has a limit, so a hung one can't keep the sync busy for good. */
const TIMEOUT_MS: Record<Program, number> = {
  gh: 20_000,
  git: 45_000,
  orca: 30_000,
  launchctl: 10_000,
  open: 10_000,
  explorer: 10_000,
  'xdg-open': 10_000
}
/** Git settings from the environment that stay; the others could change the repo or the author. */
const KEPT_GIT_VARIABLES = /^GIT_(?:SSL_|HTTP_|EXEC_PATH$)/

export function createSyncContext(orca: OrcaWorkerApi): SyncContext {
  const home = process.env.HOME || process.env.USERPROFILE || homedir()
  const platform = process.platform
  return {
    home,
    platform,
    // Orca starts this worker as its own child process.
    hostId: String(process.ppid),
    run: (params) => runProgram({ ...params, home, platform }),
    store: {
      get: async (key) => orca.storage.get(key),
      set: async ({ key, value }) => {
        await orca.storage.set(key, toJsonValue(value))
      }
    },
    log: (message) => orca.log(message)
  }
}

type StorageValue = Parameters<OrcaWorkerApi['storage']['set']>[1]

function toJsonValue(value: unknown): StorageValue {
  return JSON.parse(JSON.stringify(value ?? null))
}

export async function runProgram({
  program,
  args,
  cwd,
  timeoutMs,
  home,
  platform
}: RunParams & { home: string; platform: NodeJS.Platform }): Promise<RunResult> {
  const path = await findProgram({ program, home, platform })
  if (path === null) {
    return { code: PROGRAM_MISSING_CODE, stdout: '', stderr: `${program} is not installed` }
  }
  return new Promise((resolve) => {
    const child = execFile(
      path,
      args,
      {
        cwd: cwd ?? home,
        env: getEnvironment(home),
        timeout: timeoutMs ?? TIMEOUT_MS[program],
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true
      },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr })
        const code = typeof error.code === 'number' ? error.code : FAILED_CODE
        resolve({ code, stdout, stderr: error.killed ? `${program} took too long` : stderr })
      }
    )
    child.stdin?.end()
  })
}

function getEnvironment(home: string): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(
    ([name]) => !name.startsWith('GIT_') || KEPT_GIT_VARIABLES.test(name)
  )
  return {
    ...Object.fromEntries(kept),
    HOME: home,
    GH_HOST: 'github.com',
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    NO_COLOR: '1'
  }
}
