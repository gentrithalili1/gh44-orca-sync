import { lstat, readdir, readFile, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import type { SyncContext } from '../part'
import { createSyncError, hasErrorCode, writeFileAtomic } from '../safety'

const VARIABLE = 'ORCA_SETTINGS_FILE'
const LABEL = 'io.github.gentrithalili1.gh44-orca-sync.settings-file'
const LOGIN_FILE_NAME = `${LABEL}.plist`
const LOGIN_FILE_MODE = 0o644
const LOGIN_FILE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/launchctl</string>
    <string>setenv</string>
    <string>${VARIABLE}</string>
    <string>1</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`

type LoginFileStatus = 'missing' | 'ours' | 'foreign'
type Undo = () => Promise<void>

const agentsFolder = (home: string): string => join(home, 'Library', 'LaunchAgents')
const loginFilePath = (home: string): string => join(agentsFolder(home), LOGIN_FILE_NAME)

export async function readLoginFileStatus(home: string): Promise<LoginFileStatus> {
  const path = loginFilePath(home)
  try {
    if (!(await lstat(path)).isFile()) return 'foreign'
    return (await readFile(path, 'utf8')) === LOGIN_FILE ? 'ours' : 'foreign'
  } catch (error) {
    return isMissing(error) ? 'missing' : 'foreign'
  }
}

/**
 * Adds the login file and sets the variable for now. `save` is the last step; all or nothing. It gets
 * what the variable held before, which is empty when our own file was already there.
 */
export async function addLoginFile(params: {
  context: SyncContext
  save: (variableBefore: string) => Promise<void>
}): Promise<void> {
  const { context, save } = params
  const status = await readLoginFileStatus(context.home)
  if (status === 'foreign') {
    throw createSyncError({
      code: 'settings_file_failed',
      text: `Another file named ${LOGIN_FILE_NAME} is in ~/Library/LaunchAgents. Move it away, then try again.`
    })
  }
  const path = loginFilePath(context.home)
  let variableBefore = ''
  await runSteps({
    context,
    steps: [
      async (undo) => {
        if (status === 'ours') return
        undo.push(() => rm(path, { force: true }))
        await writeLoginFile(path)
      },
      async (undo) => {
        const before = await setVariable({ context, value: '1', undo })
        if (status !== 'ours') variableBefore = before
      },
      () => save(variableBefore)
    ]
  })
}

/** Removes only our own login file. The variable goes back to `variableBefore`, or stays for another login file. */
export async function removeLoginFile(params: {
  context: SyncContext
  variableBefore: string
  save: () => Promise<void>
}): Promise<void> {
  const { context, variableBefore, save } = params
  const status = await readLoginFileStatus(context.home)
  const isNeeded = await isVariableUsedElsewhere({ home: context.home, isOurs: status === 'ours' })
  const path = loginFilePath(context.home)
  await runSteps({
    context,
    steps: [
      async (undo) => {
        if (status !== 'ours') return
        undo.push(async () => {
          if ((await readLoginFileStatus(context.home)) === 'missing') await writeLoginFile(path)
        })
        await unlink(path)
      },
      async (undo) => {
        if (variableBefore || !isNeeded) await setVariable({ context, value: variableBefore, undo })
      },
      save
    ]
  })
}

async function runSteps(params: {
  context: SyncContext
  steps: ((undo: Undo[]) => Promise<void>)[]
}): Promise<void> {
  const undo: Undo[] = []
  try {
    for (const step of params.steps) await step(undo)
  } catch (error) {
    for (const revert of undo.toReversed()) {
      try {
        await revert()
      } catch {
        params.context.log('Could not undo one step of the settings file switch')
      }
    }
    throw error
  }
}

async function writeLoginFile(path: string): Promise<void> {
  const isWritten = await writeFileAtomic({ path, data: LOGIN_FILE, mode: LOGIN_FILE_MODE, expected: null })
  if (!isWritten) throw new Error('A login file appeared meanwhile')
}

/** Returns the value from before. An empty value unsets the variable. */
async function setVariable(params: { context: SyncContext; value: string; undo: Undo[] }): Promise<string> {
  const { context, value, undo } = params
  const before = (await runLaunchctl({ context, args: ['getenv', VARIABLE] })).trim()
  undo.push(() => changeVariable({ context, value: before }))
  await changeVariable({ context, value })
  return before
}

async function changeVariable(params: { context: SyncContext; value: string }): Promise<void> {
  const { context, value } = params
  await runLaunchctl({
    context,
    args: value ? ['setenv', VARIABLE, value] : ['unsetenv', VARIABLE]
  })
}

async function runLaunchctl(params: { context: SyncContext; args: string[] }): Promise<string> {
  const { code, stdout } = await params.context.run({ program: 'launchctl', args: params.args })
  if (code !== 0) {
    throw createSyncError({
      code: 'settings_file_failed',
      text: 'macOS did not accept the change. Restart your Mac, then try again.'
    })
  }
  return stdout
}

async function isVariableUsedElsewhere(params: { home: string; isOurs: boolean }): Promise<boolean> {
  const folder = agentsFolder(params.home)
  let names: string[]
  try {
    names = await readdir(folder)
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
  for (const name of names) {
    if (params.isOurs && name === LOGIN_FILE_NAME) continue
    try {
      if ((await readFile(join(folder, name))).includes(VARIABLE)) return true
    } catch (error) {
      const isSkippable = isMissing(error) || hasErrorCode({ error, code: 'EISDIR' })
      // A file that can't be read may set the variable, so the variable stays.
      if (!isSkippable) return true
    }
  }
  return false
}

const isMissing = (error: unknown): boolean => hasErrorCode({ error, code: 'ENOENT' })
