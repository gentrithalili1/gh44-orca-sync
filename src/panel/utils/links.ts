/** Links come from the worker and may hold repo data, so only https pages pass. */
export function getSafeUrl(url: string | undefined): string | null {
  if (!url || !URL.canParse(url)) return null
  return new URL(url).protocol === 'https:' ? url : null
}
