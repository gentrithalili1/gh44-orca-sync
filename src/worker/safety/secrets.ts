import { findInContext } from './secret-context'
import { findToken } from './secret-tokens'

const MIN_TEXT_SHARE = 0.9
const NOT_TEXT = /[^\t\n\r\x20-\x7E\xA0-\xFF]/g

export type SecretHit = { line: number }

type FindParams = {
  content: string
  /** The whole file when `content` is one value of it, so the line is the file's. */
  source?: string
}

/** Where the first secret is, 1-based. What it found stays in here: never return or log it. */
export function findSecret({ content, source }: FindParams): SecretHit | null {
  const hits = [findToken(content), findInContext(content)].flatMap((hit) => hit ?? [])
  const first = hits.toSorted((a, b) => a.index - b.index)[0]
  if (!first) return null
  const sourceIndex = source?.indexOf(first.value) ?? -1
  return source !== undefined && sourceIndex !== -1
    ? { line: getLine({ text: source, index: sourceIndex }) }
    : { line: getLine({ text: content, index: first.index }) }
}

export function hasSecret(content: string): boolean {
  return findSecret({ content }) !== null
}

/** For a file that is not UTF-8. It may still be text, so only real binary data skips the name checks. */
export function findSecretInBytes(bytes: Buffer): SecretHit | null {
  const text = decodeUtf16(bytes) ?? bytes.toString('latin1').replaceAll('\0', '')
  const isText = (text.match(NOT_TEXT)?.length ?? 0) <= text.length * (1 - MIN_TEXT_SHARE)
  if (isText || hasUtf16Mark(bytes)) return findSecret({ content: text })
  const token = findToken(text)
  return token && { line: getLine({ text, index: token.index }) }
}

function decodeUtf16(bytes: Buffer): string | null {
  if (!hasUtf16Mark(bytes)) return null
  return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes)
}

function hasUtf16Mark(bytes: Buffer): boolean {
  return (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
}

function getLine({ text, index }: { text: string; index: number }): number {
  return text.slice(0, index).split('\n').length
}
