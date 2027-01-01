import type { AppState, ChangeView, PartId, SettingsFileState } from '../../protocol'
import type { SyncContext, SyncPart } from '../part'
import { checkRepo, writeRepoData } from '../repo'
import { applyHere, backUp, rememberSynced, type Failure } from './apply-changes'
import { assertNever } from './assert-never'
import type { PlannedChange } from './change'
import { createChangeViews } from './change-view'
import { createDataFolder } from './data-folder'
import { getItemPath } from './ids'
import { createLock } from './lock'
import { createPlan, type Plan } from './plan'
import { createRepoConnection, createStopped, type Connection, type Unconnected } from './repo-connection'
import { createSavedState, getGroupId } from './saved-state'
import { showFile } from './show-file'
import { createStaleError, createUploadError } from './sync-errors'

const COMMIT_MESSAGE = 'Sync Orca setup'

type SettingsFile = {
  read: (context: SyncContext) => Promise<SettingsFileState>
  /** Writes to the settings file for a moment, so only after a press. */
  probe: (context: SyncContext) => Promise<SettingsFileState>
  set: (params: { context: SyncContext; isOn: boolean }) => Promise<SettingsFileState>
}

type SelectionChange = { part: PartId; group?: string; isOn: boolean }

export type Engine = {
  check: () => Promise<AppState>
  apply: (changeIds: string[]) => Promise<AppState>
  viewChange: (id: string) => Promise<{ views: ChangeView[] }>
  createRepo: (name: string) => Promise<AppState>
  connectRepo: (repo: string) => Promise<AppState>
  disconnectRepo: () => Promise<AppState>
  setSelection: (params: SelectionChange) => Promise<AppState>
  setSettingsFile: (isOn: boolean) => Promise<AppState>
  checkSettingsFile: () => Promise<AppState>
  revealFile: (id: string) => Promise<{ ok: true }>
}

type EngineParams = { context: SyncContext; parts: SyncPart[]; settingsFile: SettingsFile }

export function createEngine({ context, parts, settingsFile }: EngineParams): Engine {
  const saved = createSavedState(context)
  const folder = createDataFolder(context.home)
  const repo = createRepoConnection({ context, parts, saved, folder })
  const lock = createLock()
  /** Kept so a tick in the panel doesn't ask GitHub again. Apply never uses it. */
  let lastConnection: Connection | null = null
  let lastPlan: Plan | null = null

  function forgetLast(): void {
    lastConnection = null
    lastPlan = null
  }

  async function connect(): Promise<Connection | Unconnected> {
    forgetLast()
    const connection = await repo.open()
    if (connection.status === 'connected') lastConnection = connection
    return connection
  }

  /** Compares both sides and saves what is now known to be equal. */
  async function plan({ fullName, data }: Connection): Promise<Plan> {
    const [bases, waiting, selection] = await Promise.all([
      folder.readBases(fullName),
      saved.readWaiting(),
      saved.readSelection()
    ])
    const result = await createPlan({ context, parts, data, bases, waiting, selection })
    await folder.writeBases({ repo: fullName, bases: result.bases })
    if (JSON.stringify(waiting) !== JSON.stringify(result.waiting)) await saved.writeWaiting(result.waiting)
    lastPlan = result
    return result
  }

  async function createReady({
    connection,
    failures = []
  }: {
    connection: Connection
    failures?: Failure[]
  }): Promise<AppState> {
    const result = await plan(connection)
    const failedItems = new Set(failures.map(({ item }) => getItemPath(item)))
    for (const { skip, item } of failures) result.sources.set(skip.id, { part: item.part, key: item.key })
    const { marker } = connection.data
    return {
      status: 'ready',
      repo: connection.fullName,
      login: connection.login,
      syncedAt: (await saved.readSyncedAt()) ?? (marker.status === 'ok' ? marker.syncedAt : null),
      parts: result.parts,
      changes: result.changes
        .filter((item) => !failedItems.has(getItemPath(item)))
        .map(({ change }) => change),
      skips: [...result.skips, ...failures.map(({ skip }) => skip)],
      todos: result.todos,
      settingsFile: await settingsFile.read(context)
    }
  }

  async function check(): Promise<AppState> {
    const connection = await connect()
    return connection.status === 'connected' ? createReady({ connection }) : connection
  }

  async function refreshLocally(): Promise<AppState> {
    return lastConnection ? createReady({ connection: lastConnection }) : check()
  }

  async function apply(changeIds: string[]): Promise<AppState> {
    const connection = await connect()
    if (connection.status !== 'connected') return connection
    const selection = await saved.readSelection()
    // Knowing that Orca uses the file is what allows an upload of settings.
    if (selection.parts.settings ?? true) await settingsFile.probe(context)

    const current = await plan(connection)
    const wanted = new Set(changeIds)
    const chosen = current.changes.filter(({ change }) => wanted.has(change.id))
    if (chosen.length !== wanted.size) throw createStaleError()
    if (chosen.length === 0) return createReady({ connection })

    const downs = chosen.filter(({ shouldWriteHere }) => shouldWriteHere)
    await backUp({ context, folder, downs })

    lastConnection = null
    const syncedAt = Date.now()
    const uploaded = await upload({ connection, chosen, syncedAt })
    if (uploaded.status === 'stopped') return uploaded
    const { fullName } = connection
    const ups = chosen.filter(({ shouldWriteHere }) => !shouldWriteHere)
    await rememberSynced({ folder, repo: fullName, items: ups })

    const { done, failures } = await applyHere({ context, saved, downs })
    await rememberSynced({ folder, repo: fullName, items: done })
    await saved.writeSyncedAt(syncedAt)
    lastConnection = uploaded
    return createReady({ connection: uploaded, failures })
  }

  /** Nothing on this computer has changed yet when this stops or throws. */
  async function upload({
    connection,
    chosen,
    syncedAt
  }: {
    connection: Connection
    chosen: PlannedChange[]
    syncedAt: number
  }): Promise<Connection | Extract<AppState, { status: 'stopped' }>> {
    const { clone, fullName, login, commit } = connection
    const ups = chosen.filter(({ shouldWriteRepo }) => shouldWriteRepo)
    if (ups.length === 0) return connection
    const updates = ups.map(({ part, key, item }) => ({ part, key, value: item }))
    const paths = await writeRepoData({ folder: folder.clonePath, updates, syncedAt })
    if (!(await clone.commit({ message: COMMIT_MESSAGE, paths }))) return connection

    const checked = await checkRepo({ context, fullName })
    if (checked.status === 'stopped') return createStopped({ fullName, login, reason: checked.reason })
    const result = await clone.push(commit)
    switch (result) {
      case 'pushed':
        return { ...connection, commit: await clone.getHead(), data: await repo.readData(clone) }
      case 'outdated':
        throw createStaleError()
      case 'failed':
        throw createUploadError()
      default:
        return assertNever(result)
    }
  }

  async function viewChange(id: string): Promise<{ views: ChangeView[] }> {
    if (!lastPlan) await check()
    const planned = lastPlan?.changes.find(({ change }) => change.id === id)
    if (!planned) throw createStaleError()
    return { views: createChangeViews(planned) }
  }

  async function setSelection({ part, group, isOn }: SelectionChange): Promise<AppState> {
    const selection = await saved.readSelection()
    if (group === undefined) {
      selection.parts[part] = isOn
    } else {
      const id = getGroupId({ part, group })
      const others = selection.offGroups.filter((other) => other !== id)
      selection.offGroups = isOn ? others : [...others, id]
    }
    await saved.writeSelection(selection)
    return refreshLocally()
  }

  async function revealFile(id: string): Promise<{ ok: true }> {
    if (!lastPlan) await check()
    // A failed apply can leave a skip that only the last answer had, so `sources` holds those too.
    const source = lastPlan?.sources.get(id)
    if (!source) throw createStaleError()
    await showFile({ context, path: (await source.part.localPath?.({ context, key: source.key })) ?? null })
    return { ok: true }
  }

  return {
    check: () => lock.runInTurn(check),
    apply: (changeIds) => lock.runAlone(() => apply(changeIds)),
    viewChange: (id) => lock.runInTurn(() => viewChange(id)),
    createRepo: (name) => lock.runAlone(async () => (await repo.create(name)) ?? check()),
    connectRepo: (name) => lock.runAlone(async () => (await repo.choose(name)) ?? check()),
    disconnectRepo: () =>
      lock.runAlone(async () => {
        await repo.forget()
        return check()
      }),
    setSelection: (params) => lock.runInTurn(() => setSelection(params)),
    setSettingsFile: (isOn) =>
      lock.runAlone(async () => {
        await settingsFile.set({ context, isOn })
        return refreshLocally()
      }),
    checkSettingsFile: () =>
      lock.runAlone(async () => {
        await settingsFile.probe(context)
        return refreshLocally()
      }),
    revealFile: (id) => lock.runInTurn(() => revealFile(id))
  }
}
