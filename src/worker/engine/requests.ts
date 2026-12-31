import type { OrcaWorkerApi } from 'orca/worker'

import { PART_IDS, SYNC_ERROR_CODES, type SyncErrorCode } from '../../protocol'
import { createSyncError, describeError, isRecord } from '../safety'
import type { Engine } from './engine'

/** Answers every request of src/protocol.ts. Input comes from the panel, so its shape is checked. */
export function registerRequests({ orca, engine }: { orca: OrcaWorkerApi; engine: Engine }): void {
  async function answer<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      const known = toSyncError(error)
      if (!known) orca.log(`Request failed: ${describeError(error)}`)
      // An unknown message can quote a file, so it stays out of the panel and the log.
      throw known ?? new Error('Something went wrong. Check again.')
    }
  }

  orca.panels.handle('sync.check', () => answer(engine.check))
  orca.panels.handle('sync.apply', (input) => answer(() => engine.apply(readChangeIds(input))))
  orca.panels.handle('change.view', (input) =>
    answer(() => engine.viewChange(readText({ input, key: 'id' })))
  )
  orca.panels.handle('repo.create', (input) =>
    answer(() => engine.createRepo(readText({ input, key: 'name' })))
  )
  orca.panels.handle('repo.connect', (input) =>
    answer(() => engine.connectRepo(readText({ input, key: 'repo' })))
  )
  orca.panels.handle('repo.disconnect', () => answer(engine.disconnectRepo))
  orca.panels.handle('selection.set', (input) => answer(() => engine.setSelection(readSelection(input))))
  orca.panels.handle('settingsFile.set', (input) => answer(() => engine.setSettingsFile(readIsOn(input))))
  orca.panels.handle('settingsFile.check', () => answer(engine.checkSettingsFile))
  orca.panels.handle('file.reveal', (input) =>
    answer(() => engine.revealFile(readText({ input, key: 'id' })))
  )
}

function toSyncError(error: unknown): Error | null {
  if (!(error instanceof Error) || !('code' in error) || !isSyncErrorCode(error.code)) return null
  const { code, message } = error
  return message.startsWith(`${code}: `) ? error : createSyncError({ code, text: message })
}

function isSyncErrorCode(code: unknown): code is SyncErrorCode {
  return SYNC_ERROR_CODES.some((known) => known === code)
}

function readText({ input, key }: { input: unknown; key: string }): string {
  const value = isRecord(input) ? input[key] : undefined
  if (typeof value !== 'string') throw createInputError()
  return value
}

function readIsOn(input: unknown): boolean {
  const value = isRecord(input) ? input.isOn : undefined
  if (typeof value !== 'boolean') throw createInputError()
  return value
}

function readChangeIds(input: unknown): string[] {
  const ids = isRecord(input) ? input.changeIds : undefined
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw createInputError()
  return ids
}

function readSelection(input: unknown): Parameters<Engine['setSelection']>[0] {
  const id = readText({ input, key: 'part' })
  const part = PART_IDS.find((known) => known === id)
  if (!part) throw createInputError()
  const isOn = readIsOn(input)
  return isRecord(input) && input.group !== undefined
    ? { part, group: readText({ input, key: 'group' }), isOn }
    : { part, isOn }
}

function createInputError(): Error {
  return Object.assign(new Error('The request is not valid'), { code: 'invalid_params' })
}
