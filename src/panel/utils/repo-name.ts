const NAME_PATTERN = /^(?!-)[A-Za-z0-9._-]+$/

export const isRepoName = (name: string): boolean => NAME_PATTERN.test(name) && name !== '.' && name !== '..'

/** `owner/name`, or `name` for a repo of the signed-in account. */
export function isRepoPath(path: string): boolean {
  const halves = path.split('/')
  return halves.length <= 2 && halves.every(isRepoName)
}
