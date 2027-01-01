import { join } from 'node:path'

import { getSettingsPath, readSettingsDocument } from '../../orca-settings'
import type { SyncContext } from '../../part'
import { isRecord, parseJson, readTextFile } from '../../safety'
import { isPluginKey, isSafeGitRef, isSafeGitUrl, type PluginSource } from './utils/plugin-source'
import { cleanName, isOwnKey, type PluginValue } from './utils/plugin-value'

export type InstalledPlugin = PluginValue & { key: string }

const OFFICIAL_CATALOG = 'stablyai/orca-plugins'
const COMMUNITY_CATALOG = 'stablyai/orca-community-plugins'
const VERSION_OR_COMMIT = /^(?:v?\d+\.\d+\.\d+(?:[-+].*)?|[0-9a-f]{40}|[0-9a-f]{64})$/i
const TERMINAL_THEME_NAMES = new Set([
  'terminal.darkTheme',
  'terminal.lightTheme',
  'terminalThemeDark',
  'terminalThemeLight'
])

/** Null when Orca's answer can't be trusted as the full list. */
export async function readPlugins(context: SyncContext): Promise<InstalledPlugin[] | null> {
  const { code, stdout } = await context.run({
    program: 'orca',
    args: ['plugin', 'list', '--json']
  })
  const reply = parseJson(stdout)
  const result = isRecord(reply) ? reply.result : null
  if (code !== 0 || !isRecord(result) || !Array.isArray(result.plugins)) return null
  const refs = await readTrackedRefs(context)
  const plugins: InstalledPlugin[] = []
  for (const entry of result.plugins) {
    // Orca hides the key of a broken folder, so this could be any plugin of the last sync.
    if (!isRecord(entry) || typeof entry.pluginKey !== 'string') return null
    const key = entry.pluginKey
    if (!isPluginKey(key)) return null
    if (entry.bundled === true || isOwnKey(key)) continue
    const source = toSource({ key, entry, ref: refs.get(key) })
    if (!source) continue
    const name = typeof entry.name === 'string' ? cleanName(entry.name) : ''
    plugins.push({ key, name: name || key, hasCode: entry.execution !== 'data', source })
  }
  return plugins
}

/** Null for a bundled plugin. Anything without a place to download from counts as local. */
function toSource(params: {
  key: string
  entry: Record<string, unknown>
  ref: string | undefined
}): PluginSource | null {
  const { key, entry, ref } = params
  const source = isRecord(entry.source) ? entry.source : {}
  if (source.kind === 'bundled') return null
  if (source.kind === 'marketplace' && isRecord(source.marketplace)) {
    const catalog = toCatalog(source.marketplace.reference)
    if (catalog) return { kind: 'catalog', id: key, catalog }
  }
  if (source.kind === 'git' && typeof source.url === 'string' && isSafeGitUrl(source.url)) {
    return ref ? { kind: 'git', url: source.url, ref } : { kind: 'git', url: source.url }
  }
  return { kind: 'local' }
}

function toCatalog(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const repo = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(url)?.[1]?.toLowerCase()
  if (repo === OFFICIAL_CATALOG) return 'official'
  if (repo === COMMUNITY_CATALOG) return 'community'
  return isSafeGitUrl(url) ? url : null
}

/**
 * Branches that Git plugins follow. `orca plugin list` leaves them out, so they come from Orca's
 * install record, read only. Versions and commits are left out: they change with every update.
 */
async function readTrackedRefs(context: SyncContext): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  const path = join(getOrcaDataFolder(context), 'plugins', 'plugins.lock.json')
  const lock = parseJson(await readOptionalText(path))
  if (!isRecord(lock) || !isRecord(lock.plugins)) return refs
  for (const [key, entry] of Object.entries(lock.plugins)) {
    const source = isRecord(entry) ? entry.source : null
    if (!isRecord(source) || source.kind !== 'git' || typeof source.ref !== 'string') continue
    const { ref } = source
    if (isSafeGitRef(ref) && !VERSION_OR_COMMIT.test(ref)) refs.set(key, ref)
  }
  return refs
}

function getOrcaDataFolder({ home, platform }: SyncContext): string {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca')
  if (platform === 'win32') return join(home, 'AppData', 'Roaming', 'orca')
  return join(home, '.config', 'orca')
}

/** Plugins whose colors the terminal uses, by key. */
export async function readTerminalThemePlugins(home: string): Promise<Set<string>> {
  const keys = new Set<string>()
  const document = readSettingsDocument(await readOptionalText(getSettingsPath(home)))
  if (document.status === 'invalid') return keys
  for (const [name, value] of document.values) {
    if (!TERMINAL_THEME_NAMES.has(name) || typeof value !== 'string') continue
    const key = /^plugin:([^/]+)/.exec(value)?.[1]
    if (key) keys.add(key)
  }
  return keys
}

/** Empty when the file is missing or can't be read: both callers only add detail. */
async function readOptionalText(path: string): Promise<string> {
  try {
    const file = await readTextFile(path)
    return file.status === 'ok' ? file.text : ''
  } catch {
    return ''
  }
}
