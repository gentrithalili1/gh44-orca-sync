import type { StopReason } from '../../protocol'
import { createSyncError } from '../safety'
import { assertNever } from './assert-never'

export function createStaleError(): Error {
  return createSyncError({
    code: 'stale_check',
    text: 'Something changed since the last check. Check again.'
  })
}

export function createNameError(): Error {
  return createSyncError({
    code: 'invalid_name',
    text: 'Use letters, numbers, dots, dashes and underscores, as name or owner/name.'
  })
}

export function createOfflineError(): Error {
  return createSyncError({
    code: 'git_failed',
    text: 'GitHub did not answer. Check your connection, then try again.'
  })
}

export function createUploadError(): Error {
  return createSyncError({
    code: 'git_failed',
    text: 'GitHub refused the upload. Nothing on this computer was changed. Try again.'
  })
}

export function createNoFileError(): Error {
  return createSyncError({ code: 'not_supported', text: 'There is no file to show for this.' })
}

export function createConnectError(reason: StopReason): Error {
  switch (reason) {
    case 'missing':
      return createSyncError({
        code: 'repo_not_found',
        text: 'GitHub cannot find this repo for your account.'
      })
    case 'moved':
      return createSyncError({
        code: 'repo_not_found',
        text: 'This repo has a new name or owner. Use the new one.'
      })
    case 'public':
      return createSyncError({
        code: 'repo_not_private',
        text: 'This repo is not private. Make it private first.'
      })
    case 'publicPages':
      return createSyncError({
        code: 'repo_has_pages',
        text: 'This repo has a GitHub Pages site, which can be public. Turn Pages off first.'
      })
    case 'unverified':
      return createSyncError({
        code: 'git_failed',
        text: 'GitHub could not confirm that the repo is private. Try again.'
      })
    default:
      return assertNever(reason)
  }
}
