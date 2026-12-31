import type { SyncPart } from '../part'
import { toBytes, withEncoding, type Value } from '../repo'
import { hasSecret, isRecord, parseJson } from '../safety'

const MAX_LENGTH = 200
const MAX_LINES = 3
export const HIDDEN_TEXT = 'Hidden, it looks like a secret'

/** Control, direction, zero-width and tag characters, which can make text look like something else. */
const INVISIBLE =
  /(?![\t\n])[\p{Cc}\u00AD\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu

/** Text from a file or the repo, unless it could show a secret. */
export function toSafeText(text: string): string {
  return hasSecret(text) ? HIDDEN_TEXT : showInvisible(text)
}

export function showInvisible(text: string): string {
  return text.replaceAll(
    INVISIBLE,
    (character) => `[U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`
  )
}

export function isSecretValue(value: Value | null): boolean {
  return value !== null && value.encoding === 'utf8' && hasSecret(value.content)
}

/** One side of a conflict in a few words; `other` is the other side, to show only what differs. */
export function summarizeSide({
  value,
  other,
  storage
}: {
  value: Value | null
  other: Value | null
  storage: SyncPart['storage']
}): string {
  if (value === null) return 'Removed'
  if (isSecretValue(value)) return HIDDEN_TEXT
  if (storage === 'json') return showInvisible(shorten(formatJson(parseJson(value.content))))
  if (value.encoding === 'base64') return `${Math.ceil(toBytes(value).length / 1024)} KB file`
  const otherLines = new Set(
    other ? withEncoding({ value: other, encoding: 'utf8' }).content.split('\n') : []
  )
  const lines = value.content.split('\n').filter((line) => line.trim() !== '' && !otherLines.has(line))
  if (lines.length === 0) return 'Only removed or moved lines'
  return showInvisible(shorten(lines.slice(0, MAX_LINES).join('\n')))
}

function formatJson(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
    return value.join(', ') || 'None'
  if (isRecord(value)) {
    return Object.entries(value)
      .map(([key, entry]) => `${key}: ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`)
      .join(', ')
  }
  return JSON.stringify(value)
}

function shorten(text: string): string {
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text
}
