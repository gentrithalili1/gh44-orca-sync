import { assert, test } from 'orca/testing'

import { getSafeUrl } from './links'

test('passes https pages only', () => {
  assert.equal(getSafeUrl('https://example.com/a'), 'https://example.com/a')
  for (const url of ['http://example.com', 'javascript:alert(1)', 'file:///etc', 'nope', undefined]) {
    assert.equal(getSafeUrl(url), null)
  }
})
