import { isRecord, parseJson } from '../../../safety'
import { isCatalog, isPluginKey, isSafeGitRef, isSafeGitUrl, type PluginSource } from './plugin-source'

/** What the repo holds for one plugin. No version, so an update is no change. */
export type PluginValue = { name: string; hasCode: boolean; source: PluginSource }

export const OWN_ID = 'gh44-orca-sync'
const MAX_NAME_LENGTH = 100

export function isOwnKey(key: string): boolean {
  return key.endsWith(`.${OWN_ID}`)
}

export function serializePlugin(value: PluginValue): string {
  return JSON.stringify({ name: value.name, hasCode: value.hasCode, source: value.source })
}

/** Null when the entry is not one this plugin would write. The repo is not trusted. */
export function parsePlugin(params: { key: string; content: string }): PluginValue | null {
  const { key, content } = params
  if (!isPluginKey(key) || isOwnKey(key)) return null
  const value = parseJson(content)
  if (!isRecord(value) || typeof value.hasCode !== 'boolean') return null
  const name = typeof value.name === 'string' ? cleanName(value.name) : ''
  const source = parseSource({ key, source: value.source })
  return name && source ? { name, hasCode: value.hasCode, source } : null
}

function parseSource(params: { key: string; source: unknown }): PluginSource | null {
  const { key, source } = params
  if (!isRecord(source)) return null
  const { id, catalog, url, ref } = source
  switch (source.kind) {
    case 'local':
      return { kind: 'local' }
    case 'catalog':
      return id === key && typeof catalog === 'string' && isCatalog(catalog)
        ? { kind: 'catalog', id: key, catalog }
        : null
    case 'git':
      if (typeof url !== 'string' || !isSafeGitUrl(url)) return null
      if (ref === undefined) return { kind: 'git', url }
      return typeof ref === 'string' && isSafeGitRef(ref) ? { kind: 'git', url, ref } : null
    default:
      return null
  }
}

/** One short line, without control or text direction characters. */
export function cleanName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
}
