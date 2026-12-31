import type { PluginSource } from './plugin-source'

/** "github.com/acme/calendar" or "the community catalog". Null for a local folder. */
export function describePluginOrigin(source: PluginSource): string | null {
  switch (source.kind) {
    case 'local':
      return null
    case 'catalog':
      return source.catalog === 'official' || source.catalog === 'community'
        ? `the ${source.catalog} catalog`
        : `the catalog ${shortenUrl(source.catalog)}`
    case 'git':
      return source.ref ? `${shortenUrl(source.url)} (${source.ref})` : shortenUrl(source.url)
    default: {
      const other: never = source
      throw new Error(`Unknown source ${JSON.stringify(other)}`)
    }
  }
}

/** Host and path. The host always stays, since it says who is trusted. */
function shortenUrl(url: string): string {
  const isScp = !url.includes('://')
  const address = url.replace(/^[a-z]+:\/\//, '').replace(/^[^@/]*@/, '')
  return (isScp ? address.replace(':', '/') : address).replace(/(?:\.git)?\/?$/, '')
}
