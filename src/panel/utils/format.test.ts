import { assert, test } from 'orca/testing'

import { formatCount, formatRelativeTime } from './format'

const now = Date.UTC(2026, 0, 10, 12)
const MINUTE = 60_000

const format = ({ minutesAgo, locale = 'en' }: { minutesAgo: number; locale?: string }) =>
  formatRelativeTime({ at: now - minutesAgo * MINUTE, now, locale })

test('picks the largest fitting unit', () => {
  assert.equal(format({ minutesAgo: 5 }), '5m ago')
  assert.equal(format({ minutesAgo: 120 }), '2h ago')
  assert.equal(format({ minutesAgo: 3 * 24 * 60 }), '3d ago')
})

test('says now under a minute and for clocks that run ahead', () => {
  assert.equal(format({ minutesAgo: 0 }), 'now')
  assert.equal(format({ minutesAgo: -30 }), 'now')
})

test('follows the language of Orca and survives a bad one', () => {
  assert.equal(
    format({ minutesAgo: 120, locale: 'de' }),
    new Intl.RelativeTimeFormat('de', { numeric: 'auto', style: 'narrow' }).format(-2, 'hour')
  )
  assert.equal(format({ minutesAgo: 120, locale: 'not a locale' }), '2h ago')
  assert.equal(formatCount({ count: 1234, locale: 'de' }), '1.234')
})
