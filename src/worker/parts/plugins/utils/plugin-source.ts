/** Where a plugin can be installed from. */
export type PluginSource =
  | { kind: 'catalog'; id: string; catalog: string }
  | { kind: 'git'; url: string; ref?: string }
  | { kind: 'local' }

export const CATALOG_NAMES = ['official', 'community'] as const

const ID = '[a-z0-9]+(?:-[a-z0-9]+)*'
const PLUGIN_KEY = new RegExp(`^(${ID})\\.(${ID})$`)
const MAX_ID_LENGTH = 64
const MAX_URL_LENGTH = 2_048
const MAX_REF_LENGTH = 255
const RESERVED_IDS = new Set(['prototype', 'constructor'])

const HOST = '[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?'
const PATH = '[A-Za-z0-9._~%+/-]+'
const HTTPS_URL = new RegExp(`^https://(${HOST})(?::\\d{1,5})?/(${PATH})$`)
// `git@` names the SSH user, which is no credential. A password is refused.
const SSH_URL = new RegExp(`^ssh://(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?(${HOST})(?::\\d{1,5})?/(${PATH})$`)
const SCP_URL = new RegExp(`^[A-Za-z0-9_][A-Za-z0-9._-]*@(${HOST}):(${PATH})$`)

/** `<publisher>.<id>`, by Orca's own rules. */
export function isPluginKey(key: string): boolean {
  const ids = PLUGIN_KEY.exec(key)?.slice(1)
  return !!ids && ids.every((id) => id.length <= MAX_ID_LENGTH && !RESERVED_IDS.has(id))
}

/** HTTPS or SSH only: other Git transports can run commands. */
export function isSafeGitUrl(url: string): boolean {
  if (url.length > MAX_URL_LENGTH) return false
  const match = HTTPS_URL.exec(url) ?? SSH_URL.exec(url) ?? SCP_URL.exec(url)
  const [, host, path] = match ?? []
  if (!host || !path || host.includes('..')) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return false
  }
  if (/[\p{Cc}\\]/u.test(decoded) || path.startsWith('-')) return false
  return decoded.split('/').every((part) => part !== '.' && part !== '..')
}

export function isSafeGitRef(ref: string): boolean {
  return (
    ref.length <= MAX_REF_LENGTH &&
    /^[A-Za-z0-9_][A-Za-z0-9._/+-]*$/.test(ref) &&
    !/\.\.|\/\/|\/\.|\.lock$|[/.]$/.test(ref)
  )
}

export function isCatalog(catalog: string): boolean {
  return CATALOG_NAMES.some((name) => name === catalog) || isSafeGitUrl(catalog)
}
