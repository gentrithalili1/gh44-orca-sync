import { assert } from 'orca/testing'

import type { Skip } from '../../protocol'
import type { Computer, World } from './world'

export const FONT = 'terminal.fontSize'
export const BLINK = 'terminal.cursorBlink'
export const FAMILY = 'editor.fontFamily'

/** Two computers with the same settings, both connected and in sync. */
export async function connectTwo({
  world,
  settings
}: {
  world: World
  settings: Record<string, unknown>
}): Promise<[Computer, Computer]> {
  const first = await world.addComputer({ settings })
  await first.worker.request('repo.create', { name: 'gh44-orca-data' })
  await first.worker.request('settingsFile.check')
  await first.sync()
  const second = await world.addComputer({ settings })
  await second.worker.request('repo.connect', { repo: 'gh44-orca-data' })
  await second.worker.request('settingsFile.check')
  return [first, second]
}

export function findSkip<R extends Skip['reason']>({
  skips,
  reason
}: {
  skips: Skip[]
  reason: R
}): Extract<Skip, { reason: R }> {
  const skip = skips.find((entry): entry is Extract<Skip, { reason: R }> => entry.reason === reason)
  assert(skip, `no ${reason} skip`)
  return skip
}
