// How Orca tells facts in MEMORY.md apart (bot-memory-lines.ts in its source): by their words, without
// the bullet, the date and the source it adds.

const SEED_INTRO = 'One line per fact, newest first. Longer notes go in memory/<topic>.md.'
const SOURCE_SEPARATOR = ' · from: '
const BULLET = /^[-*]\s+/
// Headings, table rows, HTML comments and rules.
const NOT_A_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:-]+$)/
const DATED_TEXT = /^\d{4}-\d{2}-\d{2}(?:\s*[\u2013\u2014]\s*|[:\uFF1A-]\s*|\s+[:\uFF1A-](?:\s+|$)|\s+)(.*)$/

/** What the line says, or null when it states no fact. */
export function toFactKey(line: string): string | null {
  const plain = line.trim()
  if (plain === SEED_INTRO || NOT_A_FACT.test(plain)) return null
  const body = plain.replace(BULLET, '')
  const text = DATED_TEXT.exec(body)?.[1]?.trim() ?? body
  const sourceAt = text.lastIndexOf(SOURCE_SEPARATOR)
  return (sourceAt > 0 ? text.slice(0, sourceAt) : text).replace(/\s+/g, ' ').trim() || null
}
