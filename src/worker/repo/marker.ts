import { createSyncError, isRecord, parseJson } from '../safety'

export const MARKER_FILE = 'gh44-orca-sync.json'
export const DATA_VERSION = 1

export type Marker =
  | { status: 'ok'; syncedAt: number | null }
  | { status: 'newer' }
  /** The file is there but can't be read, so the repo is ours and needs a repair. */
  | { status: 'damaged' }
  | { status: 'none' }

/** What GitHub or the person adds to a new repo. */
const HARMLESS_FILE = /^(?:(?:readme|licen[cs]e)(?:\.[a-z]+)?|\.gitignore|\.gitattributes)$/i

export function parseMarker(text: string): Marker {
  const value = parseJson(text)
  if (!isRecord(value) || typeof value.version !== 'number') return { status: 'damaged' }
  if (value.version > DATA_VERSION) return { status: 'newer' }
  if (value.version !== DATA_VERSION) return { status: 'damaged' }
  const { syncedAt } = value
  return {
    status: 'ok',
    syncedAt: typeof syncedAt === 'number' && Number.isFinite(syncedAt) ? syncedAt : null
  }
}

export function formatMarker(syncedAt: number): string {
  return `${JSON.stringify({ version: DATA_VERSION, syncedAt }, null, 2)}\n`
}

/** Only a repo that is ours, or that holds nothing yet, may be read or written. */
export function assertOwnRepo({ marker, paths }: { marker: Marker; paths: string[] }): void {
  switch (marker.status) {
    case 'ok':
      return
    case 'newer':
      throw createSyncError({
        code: 'not_supported',
        text: 'A newer version of this plugin wrote the repo. Update the plugin on this computer.'
      })
    case 'damaged':
      throw createSyncError({
        code: 'git_failed',
        text: `${MARKER_FILE} in the repo is damaged. Restore it on GitHub, then try again.`
      })
    case 'none':
      if (paths.every((path) => HARMLESS_FILE.test(path))) return
      throw createSyncError({
        code: 'repo_not_empty',
        text: 'This repo holds other files. Use an empty repo, or one this plugin made.'
      })
    default:
      return assertNever(marker)
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`)
}
