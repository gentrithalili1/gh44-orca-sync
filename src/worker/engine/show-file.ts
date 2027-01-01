import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { SyncContext } from '../part'
import { createSyncError, isInside } from '../safety'
import { createNoFileError } from './sync-errors'

/** Shows a file of the person's home folder in Finder or the file manager. */
export async function showFile({
  context,
  path
}: {
  context: SyncContext
  path: string | null
}): Promise<void> {
  if (path === null || !isInside({ root: context.home, path }) || !(await isThere(path)))
    throw createNoFileError()
  if (context.platform === 'win32') {
    // Explorer exits with 1 also when it worked.
    await context.run({ program: 'explorer', args: [dirname(path)] })
    return
  }
  const result =
    context.platform === 'darwin'
      ? await context.run({ program: 'open', args: ['-R', path] })
      : await context.run({ program: 'xdg-open', args: [dirname(path)] })
  if (result.code !== 0)
    throw createSyncError({ code: 'not_supported', text: 'The file manager could not be opened.' })
}

async function isThere(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    // Missing or not readable: either way there is nothing to show.
    return false
  }
}
