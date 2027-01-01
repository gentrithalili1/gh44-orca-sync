import { assert, hostError, test } from 'orca/testing'

import { SYNC_ERROR_CODES } from '../../protocol'
import { getErrorCode, getErrorDetail } from './errors'

test('reads the sync error code from the message when Orca replaced the code', () => {
  const error = hostError('action_failed', 'stale_check: The list changed. Check again.')
  assert.equal(getErrorCode(error), 'stale_check')
})

test('accepts a message that is only the code', () => {
  assert.equal(getErrorCode(hostError('action_failed', 'busy')), 'busy')
})

test('ignores unknown prefixes and codes later in the message', () => {
  assert.equal(getErrorCode(hostError('action_failed', 'fatal: busy: locked')), 'unknown')
  assert.equal(getErrorCode(hostError('action_failed', 'constructor: x')), 'unknown')
  assert.equal(getErrorCode(hostError('action_failed', 'busybox: not found')), 'unknown')
})

test('keeps the codes of Orca that need their own words', () => {
  assert.equal(getErrorCode(hostError('timeout', 'timed out after 120000ms')), 'timeout')
  assert.equal(getErrorCode(hostError('unavailable', 'worker is not running')), 'unavailable')
})

test('treats anything else as a general failure', () => {
  assert.equal(getErrorCode('nope'), 'unknown')
  assert.equal(getErrorCode(null), 'unknown')
  assert.equal(getErrorCode(new Error('boom')), 'unknown')
})

test('gives the text after the prefix only for codes with several causes', () => {
  const failed = hostError('action_failed', 'settings_file_failed: Close Orca first: then try again.')
  assert.equal(getErrorCode(failed), 'settings_file_failed')
  assert.equal(getErrorDetail(failed), 'Close Orca first: then try again.')
  assert.equal(getErrorDetail(hostError('action_failed', 'settings_file_failed')), null)
  const damaged = 'sync.json in the repo is damaged. Restore it on GitHub, then try again.'
  assert.equal(getErrorDetail(hostError('action_failed', `git_failed: ${damaged}`)), damaged)
  assert.equal(getErrorDetail(hostError('action_failed', 'stale_check: Check again.')), null)
  assert.equal(getErrorDetail('nope'), null)
})

test('knows every code of the contract', () => {
  for (const code of SYNC_ERROR_CODES) {
    assert.equal(getErrorCode(hostError('action_failed', `${code}: text`)), code)
  }
})
