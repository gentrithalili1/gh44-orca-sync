import { createHash } from 'node:crypto'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SLUG_LENGTH = 60
const MAX_BASE_LENGTH = 40
const MAX_SEGMENT_LENGTH = 255
const MARK_LENGTH = 8
const MARKED_SLUG = /-[0-9a-f]{8}$/
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/
// Control characters, and what Windows refuses or reads as a drive or another path part.
const UNSAFE_CHARACTERS = /[\p{Cc}\\/:*?"<>|]/u

export type BotKey = { slug: string; path: string[] }

/**
 * Made from the name alone, so every computer gets the same slug. Only a name that `labelOfSlug`
 * gives back exactly has a plain slug; any other gets a mark made from its exact spelling.
 */
export function toBotSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/^-|-$/g, '')
  const isPlain = labelOfSlug(base) === name && !MARKED_SLUG.test(base) && !WINDOWS_DEVICE.test(base)
  if (isPlain) return base
  const mark = createHash('sha256').update(name).digest('hex').slice(0, MARK_LENGTH)
  return `${base || 'bot'}-${mark}`
}

export function isBotSlug(value: string): boolean {
  return value.length <= MAX_SLUG_LENGTH && SLUG.test(value)
}

/** "code-reviewer" is "Code Reviewer": the exact name for a plain slug, a close one for others. */
export function labelOfSlug(slug: string): string {
  return slug
    .split('-')
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(' ')
}

export function isSafeSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.length <= MAX_SEGMENT_LENGTH &&
    segment.toLowerCase() !== '.git' &&
    !/[. ]$/.test(segment) &&
    !UNSAFE_CHARACTERS.test(segment)
  )
}

/** The slug and the path under it, or null for a key that is not a safe path. */
export function splitBotKey(key: string): BotKey | null {
  const [slug = '', ...path] = key.split('/')
  return isBotSlug(slug) && path.length > 0 && path.every(isSafeSegment) ? { slug, path } : null
}
