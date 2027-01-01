import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

import type { RunParams } from '../part'

export type Program = RunParams['program']

type FindProgramParams = {
  program: Program
  home: string
  platform: NodeJS.Platform
  /** Replaced in tests, so a real program is never found. */
  extraFolders?: string[]
}

/** Orca started from the Dock has a short PATH, so the usual install folders are tried after it. */
export function getExtraFolders(home: string): string[] {
  return ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local', 'bin')]
}

/** The program's full path, or null when it is not installed. */
export async function findProgram({
  program,
  home,
  platform,
  extraFolders = getExtraFolders(home)
}: FindProgramParams): Promise<string | null> {
  const name = program === 'orca' ? process.env.ORCA_CLI_COMMAND || program : program
  if (isAbsolute(name)) {
    if (await isRunnable(name)) return name
  }
  const fileName = isAbsolute(name) ? program : name
  // Windows can't start a .cmd file without a shell, so only .exe counts there.
  const suffix = platform === 'win32' && !fileName.endsWith('.exe') ? '.exe' : ''
  const folders = [...(process.env.PATH ?? '').split(delimiter), ...extraFolders]
  for (const folder of folders) {
    const path = join(folder, `${fileName}${suffix}`)
    // A relative PATH entry would run whatever sits in the current folder.
    if (isAbsolute(folder) && (await isRunnable(path))) return path
  }
  return null
}

async function isRunnable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    // Missing or not allowed: the next folder may have it.
    return false
  }
}
