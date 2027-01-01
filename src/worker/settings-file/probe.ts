import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

import type { SettingsFileState } from '../../protocol'
import { getSettingsPath, readSettingsDocument, renameSettingsKey } from '../orca-settings'
import type { SyncContext } from '../part'
import { isRecord, writeFileAtomic } from '../safety'
import { OLD_SETTING_NAMES } from './utils/old-setting-names'

type ProbeResult = SettingsFileState['status']
type Rename = { from: string; to: string }
type Attempt = ProbeResult | 'changedMeanwhile'

const RENAME_KEY = 'settingsFile.rename'
const WAIT_MS = 5_000
const POLL_MS = 50
const MAX_ATTEMPTS = 2
const MAX_UNDO_TRIES = 5
/** Only for a new file, which a probe never makes. */
const FILE_MODE = 0o644

/**
 * With the feature on, Orca renames an old key name to its new one within moments. This gives one
 * key its old name, waits for Orca, and puts it back when Orca doesn't. No value changes.
 */
export async function runProbe(params: {
  context: SyncContext
  waitMs?: number
  pollMs?: number
}): Promise<ProbeResult> {
  const { context, waitMs = WAIT_MS, pollMs = POLL_MS } = params
  const path = getSettingsPath(context.home)
  await repairInterruptedProbe({ context, path })
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = await tryProbe({ context, path, waitMs, pollMs })
    if (result !== 'changedMeanwhile') return result
  }
  return 'unknown'
}

async function tryProbe(params: {
  context: SyncContext
  path: string
  waitMs: number
  pollMs: number
}): Promise<Attempt> {
  const { context, path, waitMs, pollMs } = params
  const original = await readText(path)
  const change = original && findRename(original)
  if (original === null || !change) return 'unknown'
  const written = renameSettingsKey({ raw: original, ...change })
  if (written === null) return 'unknown'

  // Saved first, so a probe that is cut off can be repaired by the next one.
  await context.store.set({ key: RENAME_KEY, value: change })
  if (!(await tryReplace({ path, expected: original, next: written }))) {
    await context.store.set({ key: RENAME_KEY, value: null })
    return 'unknown'
  }
  const seen = await waitForOrca({ path, original, change, waitMs, pollMs })
  const result = seen ?? (await undoRename({ path, original, written, change }))
  await context.store.set({ key: RENAME_KEY, value: null })
  return result
}

/** Null when the old name is still there after the wait. */
async function waitForOrca(params: {
  path: string
  original: string
  change: Rename
  waitMs: number
  pollMs: number
}): Promise<Attempt | null> {
  const { path, original, change, waitMs, pollMs } = params
  const end = Date.now() + waitMs
  while (Date.now() < end) {
    await delay(pollMs)
    const text = await readText(path)
    if (text === original) return 'on'
    // The key is back but other text changed too: that may be an editor's save and not Orca.
    if (text !== null && hasOnlyNewName({ text, change })) return 'changedMeanwhile'
  }
  return null
}

async function undoRename(params: {
  path: string
  original: string
  written: string
  change: Rename
}): Promise<Attempt> {
  const { path, original, written, change } = params
  for (let count = 0; count < MAX_UNDO_TRIES; count++) {
    const text = await readText(path)
    if (text === null) return 'unknown'
    if (text === original) return 'on'
    if (hasOnlyNewName({ text, change })) return 'changedMeanwhile'
    const isOurs = text === written
    const next = isOurs ? original : undoneText({ text, change })
    if (next === null) return 'unknown'
    const isReadable = readSettingsDocument(text).status === 'ok'
    if (await tryReplace({ path, expected: text, next })) return isReadable ? 'off' : 'unknown'
  }
  return 'unknown'
}

async function repairInterruptedProbe(params: { context: SyncContext; path: string }): Promise<void> {
  const { context, path } = params
  const saved = await context.store.get(RENAME_KEY)
  if (!isRename(saved)) return
  const text = await readText(path)
  const next = text && undoneText({ text, change: saved })
  if (text !== null && next && !(await tryReplace({ path, expected: text, next }))) return
  await context.store.set({ key: RENAME_KEY, value: null })
}

function isRename(value: unknown): value is Rename {
  return isRecord(value) && typeof value.from === 'string' && OLD_SETTING_NAMES.get(value.from) === value.to
}

function findRename(text: string): Rename | null {
  const document = readSettingsDocument(text)
  if (document.status === 'invalid') return null
  for (const from of document.values.keys()) {
    const to = OLD_SETTING_NAMES.get(from)
    const renamed = to && renameSettingsKey({ raw: text, from, to })
    // Orca writes the plain name back, so a name with escapes in it would not come back the same.
    if (renamed && renameSettingsKey({ raw: renamed, from: to, to: from }) === text) return { from, to }
  }
  return null
}

function hasOnlyNewName({ text, change }: { text: string; change: Rename }): boolean {
  const document = readSettingsDocument(text)
  return document.status === 'ok' && document.values.has(change.from) && !document.values.has(change.to)
}

/** The same text with the key's new name back, or null when there is nothing to rename. */
function undoneText({ text, change }: { text: string; change: Rename }): string | null {
  if (readSettingsDocument(text).status === 'ok') {
    return renameSettingsKey({ raw: text, from: change.to, to: change.from })
  }
  // Someone is halfway through an edit. Names from the list hold no special pattern characters.
  const matches = [...text.matchAll(new RegExp(`"${change.to}"(?=\\s*:)`, 'g'))]
  const [match] = matches
  if (!match || matches.length > 1 || text.includes(`"${change.from}"`)) return null
  const end = match.index + match[0].length
  return text.slice(0, match.index) + JSON.stringify(change.from) + text.slice(end)
}

/** Null when the file is missing, can't be read, or isn't UTF-8 and would not survive a write. */
async function readText(path: string): Promise<string | null> {
  try {
    const bytes = await readFile(path)
    const text = bytes.toString('utf8')
    return Buffer.from(text, 'utf8').equals(bytes) ? text : null
  } catch {
    return null
  }
}

/** Replaces the file behind any link in one step, only while it still holds `expected`. */
async function tryReplace(params: { path: string; expected: string; next: string }): Promise<boolean> {
  const { path, expected, next } = params
  try {
    return await writeFileAtomic({ path, data: next, mode: FILE_MODE, expected })
  } catch {
    // Read-only, or gone: the probe then has no answer.
    return false
  }
}
