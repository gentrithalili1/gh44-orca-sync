const FALLBACK_LOCALE = 'en'
const MINUTE_MS = 60_000
const UNITS = [
  { unit: 'year', ms: 365 * 24 * 60 * MINUTE_MS },
  { unit: 'month', ms: 30 * 24 * 60 * MINUTE_MS },
  { unit: 'day', ms: 24 * 60 * MINUTE_MS },
  { unit: 'hour', ms: 60 * MINUTE_MS },
  { unit: 'minute', ms: MINUTE_MS }
] as const

function getSafeLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? FALLBACK_LOCALE
  } catch (error) {
    if (error instanceof RangeError) return FALLBACK_LOCALE
    throw error
  }
}

export function formatCount({ count, locale }: { count: number; locale: string }): string {
  return new Intl.NumberFormat(getSafeLocale(locale)).format(count)
}

export function formatRelativeTime({ at, now, locale }: { at: number; now: number; locale: string }): string {
  const format = new Intl.RelativeTimeFormat(getSafeLocale(locale), {
    numeric: 'auto',
    style: 'narrow'
  })
  const elapsed = now - at
  const fitting = UNITS.find(({ ms }) => elapsed >= ms)
  if (!fitting) return format.format(0, 'second')
  return format.format(-Math.floor(elapsed / fitting.ms), fitting.unit)
}
