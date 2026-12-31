const HALF = /^[A-Za-z0-9._-]+$/
const MAX_NAME_LENGTH = 100

export type RepoName = { owner: string; name: string; fullName: string }

/** `name` or `owner/name`; null when GitHub or a command line could read it as something else. */
export function parseRepoName({ input, login }: { input: unknown; login: string }): RepoName | null {
  if (typeof input !== 'string') return null
  const halves = input.trim().split('/')
  const [owner, name] = halves.length === 1 ? [login, halves[0]] : halves
  if (halves.length > 2 || !owner || !name || !isSafeHalf(owner) || !isSafeHalf(name)) return null
  // GitHub drops this ending, so the repo would get another name than the one we save.
  if (name.toLowerCase().endsWith('.git')) return null
  return { owner, name, fullName: `${owner}/${name}` }
}

export function isSafeHalf(half: string): boolean {
  return (
    HALF.test(half) &&
    half.length <= MAX_NAME_LENGTH &&
    !half.startsWith('-') &&
    half !== '.' &&
    half !== '..'
  )
}

export function getRepoUrl(fullName: string): string {
  return `https://github.com/${fullName}`
}
