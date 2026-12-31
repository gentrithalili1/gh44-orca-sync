import type { SyncErrorCode } from '../../protocol'

export type SyncError = Error & { code: SyncErrorCode }

/** Orca passes only the message to the panel, so the code goes in front of it. */
export function createSyncError({ code, text }: { code: SyncErrorCode; text: string }): SyncError {
  return Object.assign(new Error(`${code}: ${text}`), { code })
}

export function hasErrorCode({ error, code }: { error: unknown; code: string }): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

/** For the log: the kind of error only, since a message can quote file contents. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  return 'code' in error && typeof error.code === 'string' ? `${error.name} ${error.code}` : error.name
}
