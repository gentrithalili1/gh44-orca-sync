import { isRecord, parseJson } from '../../../safety'

const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const MAX_URL_LENGTH = 2048
const VERSION = /^v\d{1,3}(?:\.\d{1,3})?$/
/** At most two digits, at the end: "mcp", "tools", "context7". */
const PLAIN_WORD = /^[A-Z]?[a-z]+\d{0,2}$/
const MAX_WORD_LENGTH = 16
const MAX_WORDS = 4
/** Five consonants in a row look like random letters. */
const RANDOM_LETTERS = /[^aeiouy\d]{5}/i
const WINDOWS_ARGUMENT = /^[A-Za-z0-9._-]+$/
const PLAIN_ARGUMENT = /^[\w@%+=:,./-]+$/

/** A tool without a URL runs a command, or has an address that looks like it holds a key. */
export type Tool = { name: string; url?: string }

const sortTools = (tools: Tool[]): Tool[] => tools.toSorted((one, other) => (one.name < other.name ? -1 : 1))

/** Some services put the key in the host or the path, so anything but short plain words is refused. */
function isPlainPart(part: string): boolean {
  if (VERSION.test(part)) return true
  const words = part.split(/[-_.]/)
  const hasPlainWords = words.every(
    (word) =>
      PLAIN_WORD.test(word) &&
      word.length <= MAX_WORD_LENGTH &&
      !RANDOM_LETTERS.test(word) &&
      (!/\d/.test(word) || word.replace(/\d/g, '').length > 2)
  )
  // Groups such as ab12-cd34 are a key too.
  return hasPlainWords && words.length <= MAX_WORDS && words.filter((word) => /\d/.test(word)).length <= 1
}

/**
 * Without user, query and fragment; null when it is no web address or a part could be a key. What is
 * left holds only letters, digits and . _ - : / so it is safe in every shell.
 */
function cleanUrl(value: string): string | null {
  if (value.length > MAX_URL_LENGTH || !URL.canParse(value)) return null
  const { protocol, hostname, origin, pathname } = new URL(value)
  if (protocol !== 'https:' && protocol !== 'http:') return null
  const path = pathname.replace(/^\/|\/$/g, '')
  const parts = [...hostname.split('.'), ...(path === '' ? [] : path.split('/'))]
  return parts.every(isPlainPart) ? `${origin}${pathname}` : null
}

function toTools(rows: unknown): Tool[] | null {
  if (!Array.isArray(rows)) return null
  const tools: Tool[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row.name !== 'string' || !TOOL_NAME.test(row.name)) return null
    const url = typeof row.url === 'string' ? cleanUrl(row.url) : null
    tools.push(url ? { name: row.name, url } : { name: row.name })
  }
  const hasUniqueNames = new Set(tools.map((tool) => tool.name)).size === tools.length
  return hasUniqueNames ? sortTools(tools) : null
}

/** From Orca's bot-tools.json. Only names and cleaned URLs leave this function. */
export function readOrcaTools(text: string): Tool[] | null {
  const file = parseJson(text)
  return isRecord(file) ? toTools(file.servers) : null
}

/** From a synced tools.json; null when it has another shape. */
export function parseTools(text: string): Tool[] | null {
  const file = parseJson(text)
  const rows = isRecord(file) ? file.tools : undefined
  const hasOtherUrl =
    Array.isArray(rows) &&
    rows.some((row) => isRecord(row) && row.url !== undefined && !/^https?:\/\//i.test(String(row.url)))
  return hasOtherUrl ? null : toTools(rows)
}

export function printTools(tools: Tool[]): string {
  return `${JSON.stringify({ tools: sortTools(tools) }, null, 2)}\n`
}

/** The tools of `wanted` that `present` lacks, by name and address. */
export function findMissingTools(params: { wanted: Tool[]; present: Tool[] }): Tool[] {
  return params.wanted.filter(
    ({ name, url }) => !params.present.some((tool) => tool.name === name && tool.url === url)
  )
}

export function hasSameTools(params: { here: string; repo: string }): boolean {
  const here = parseTools(params.here)
  const repo = parseTools(params.repo)
  return here !== null && repo !== null && printTools(here) === printTools(repo)
}

/** The tools of both, or null when one name has two addresses. */
export function mergeTools(params: { here: string; repo: string }): string | null {
  const here = parseTools(params.here)
  const repo = parseTools(params.repo)
  if (!here || !repo) return null
  const added = findMissingTools({ wanted: repo, present: here })
  const hasClash = added.some((tool) => here.some(({ name }) => name === tool.name))
  return hasClash ? null : printTools([...here, ...added])
}

export function describeToolsChange(params: { before: string | null; after: string | null }): string {
  const before = parseTools(params.before ?? '{"tools":[]}') ?? []
  const after = parseTools(params.after ?? '{"tools":[]}') ?? []
  const added = findMissingTools({ wanted: after, present: before }).length
  const removed = findMissingTools({ wanted: before, present: after }).length
  return [added > 0 ? `+${added}` : '', removed > 0 ? `−${removed}` : ''].filter(Boolean).join(' ')
}

const quote = (value: string): string =>
  PLAIN_ARGUMENT.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`

/** How the person adds `tool`; `hasOther` is true when another tool here has its name. */
export function describeToolSetup(params: {
  tool: Tool
  botName: string
  hasOther: boolean
  platform: NodeJS.Platform
}): string {
  const { tool, botName, hasOther, platform } = params
  // cmd.exe has no quotes that hold every name, so there the step comes without a command.
  const hasCommand = platform !== 'win32' || WINDOWS_ARGUMENT.test(botName)
  const add = (address: string): string =>
    hasCommand
      ? `with orca bot tools add ${address} --name ${tool.name} --bot ${quote(botName)}`
      : `in the settings of ${botName}, with the name ${tool.name}`
  if (!tool.url) {
    return `Its command or address is not synced, because it can hold a key. Copy it from your other computer and add it ${add('<command>')}.`
  }
  const first = hasOther ? 'Another tool here has this name, so remove that one first. ' : ''
  return hasCommand
    ? `${first}Add it ${add(tool.url)}, then sign in.`
    : `${first}Add ${tool.url} ${add(tool.url)}. Then sign in.`
}
