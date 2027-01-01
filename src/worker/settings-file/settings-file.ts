import type { SettingsFileState } from '../../protocol'
import type { SyncContext } from '../part'
import { createSyncError, describeError, hasErrorCode, isRecord } from '../safety'
import { addLoginFile, readLoginFileStatus, removeLoginFile } from './login-file'
import { runProbe } from './probe'

type SavedState = {
  /** The last answer of a probe. */
  status: SettingsFileState['status']
  /** What the person chose and which Orca ran then. Null once a probe has settled it. */
  choice: { wanted: 'on' | 'off'; hostId: string } | null
  /** What the variable held before our login file; null while we have not changed it. */
  variableBefore: string | null
}

const STATE_KEY = 'settingsFile.state'
const STATUSES = ['on', 'off', 'unknown'] as const
const WINDOWS_STEPS = [
  'Open Command Prompt and run: setx ORCA_SETTINGS_FILE 1',
  'Quit Orca and open it again.'
]
const LINUX_STEPS = [
  'Add this line to ~/.config/environment.d/orca.conf: ORCA_SETTINGS_FILE=1',
  'Log out and in again, then open Orca.'
]

/** Last known state. Never writes. */
export async function readSettingsFileState(context: SyncContext): Promise<SettingsFileState> {
  const saved = await readSaved(context)
  const isMac = context.platform === 'darwin'
  const isManaged = isMac && (await readLoginFileStatus(context.home)) === 'ours'
  return {
    status: getStatus({ context, saved, isManaged }),
    control: isMac ? 'button' : 'manual',
    isManaged,
    shouldRestart: saved.choice?.hostId === context.hostId,
    steps: getSteps(context.platform)
  }
}

/** Until a probe answers, a restart is taken to have done what the person chose. */
function getStatus(params: {
  context: SyncContext
  saved: SavedState
  isManaged: boolean
}): SettingsFileState['status'] {
  const { context, saved, isManaged } = params
  const { choice, status } = saved
  if (!choice || choice.hostId === context.hostId) return status
  // Without our file Orca's own rollout decides, so only a probe can tell.
  if (choice.wanted === 'off') return 'unknown'
  return isManaged ? 'on' : status
}

/** Finds out whether Orca uses the file by renaming one key to its old name. May write. */
export async function probeSettingsFile(context: SyncContext): Promise<SettingsFileState> {
  const status = await runProbe({ context })
  const saved = await readSaved(context)
  const isAfterRestart = saved.choice !== null && saved.choice.hostId !== context.hostId
  // No answer, for example without a file or a key to rename, says nothing against what was chosen.
  if (status === 'unknown' && isAfterRestart) return readSettingsFileState(context)
  // Until the restart, Orca can still answer the opposite of what was chosen.
  const isWaiting = saved.choice?.hostId === context.hostId && saved.choice.wanted !== status
  await writeSaved({ context, saved: { ...saved, status, choice: isWaiting ? saved.choice : null } })
  return readSettingsFileState(context)
}

export async function setSettingsFile(params: {
  context: SyncContext
  isOn: boolean
}): Promise<SettingsFileState> {
  const { context, isOn } = params
  if (context.platform !== 'darwin') {
    throw createSyncError({
      code: 'not_supported',
      text: 'This only works on a Mac. Follow the steps in Settings instead.'
    })
  }
  const saved = await readSaved(context)
  const choice = { wanted: isOn ? 'on' : 'off', hostId: context.hostId } as const
  try {
    await (isOn
      ? addLoginFile({
          context,
          save: (before) =>
            writeSaved({
              context,
              saved: { ...saved, choice, variableBefore: saved.variableBefore ?? before }
            })
        })
      : removeLoginFile({
          context,
          variableBefore: saved.variableBefore ?? '',
          save: () => writeSaved({ context, saved: { ...saved, choice, variableBefore: null } })
        }))
  } catch (error) {
    if (hasErrorCode({ error, code: 'settings_file_failed' })) throw error
    context.log(`Could not switch the settings file: ${describeError(error)}`)
    throw createSyncError({
      code: 'settings_file_failed',
      text: 'The login file could not be changed. Check that you can write to ~/Library/LaunchAgents, then try again.'
    })
  }
  return readSettingsFileState(context)
}

function getSteps(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return []
  return platform === 'win32' ? WINDOWS_STEPS : LINUX_STEPS
}

async function readSaved(context: SyncContext): Promise<SavedState> {
  const value = await context.store.get(STATE_KEY)
  const saved = isRecord(value) ? value : {}
  return {
    status: STATUSES.find((status) => status === saved.status) ?? 'unknown',
    choice: readChoice(saved.choice),
    variableBefore: typeof saved.variableBefore === 'string' ? saved.variableBefore : null
  }
}

function readChoice(value: unknown): SavedState['choice'] {
  if (!isRecord(value) || typeof value.hostId !== 'string') return null
  const { wanted, hostId } = value
  return wanted === 'on' || wanted === 'off' ? { wanted, hostId } : null
}

function writeSaved(params: { context: SyncContext; saved: SavedState }): Promise<void> {
  return params.context.store.set({ key: STATE_KEY, value: params.saved })
}
