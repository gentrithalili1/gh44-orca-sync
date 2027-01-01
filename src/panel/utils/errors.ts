import { SYNC_ERROR_CODES, type SyncErrorCode } from '../../protocol'

export type ErrorCode = SyncErrorCode | 'timeout' | 'unavailable' | 'unknown'

/** Orca drops codes it does not know, so ours is read from the start of the message. */
export function getErrorCode(error: unknown): ErrorCode {
  if (!(error instanceof Error)) return 'unknown'
  const prefix = error.message.split(':', 1)[0] ?? ''
  const syncCode = SYNC_ERROR_CODES.find((known) => known === prefix)
  if (syncCode) return syncCode
  const code = 'code' in error ? error.code : null
  return code === 'timeout' || code === 'unavailable' ? code : 'unknown'
}

/** One code stands for several causes here, and the worker's words say which one and what to do. */
const CODES_WITH_DETAIL: ErrorCode[] = [
  'git_failed',
  'not_supported',
  'repo_not_found',
  'settings_file_failed'
]

/** The worker's own words, only for the codes above. */
export function getErrorDetail(error: unknown): string | null {
  const code = getErrorCode(error)
  if (!(error instanceof Error) || !CODES_WITH_DETAIL.includes(code)) return null
  return error.message.slice(code.length + 1).trim() || null
}

/** True when checking again can't help until the repo is fixed or another one is used. */
export function isRepoProblem(code: ErrorCode): boolean {
  return code === 'git_failed' || code === 'not_supported' || code === 'repo_not_empty'
}
