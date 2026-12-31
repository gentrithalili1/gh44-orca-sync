import { createSyncError } from '../safety'

export type Lock = {
  /** For short work: one after the other, and refused while something runs alone. */
  runInTurn: <T>(run: () => Promise<T>) => Promise<T>
  /** For a sync or a new repo. Held until `run` ends, also when nobody waits for it any more. */
  runAlone: <T>(run: () => Promise<T>) => Promise<T>
}

export function createLock(): Lock {
  let isRunningAlone = false
  let lastTurn: Promise<unknown> = Promise.resolve()

  function assertFree(): void {
    if (isRunningAlone)
      throw createSyncError({ code: 'busy', text: 'A sync is still running. Try again in a moment.' })
  }

  return {
    runInTurn: async (run) => {
      assertFree()
      const result = lastTurn.then(run)
      lastTurn = result.catch(() => undefined)
      return result
    },
    runAlone: async (run) => {
      assertFree()
      isRunningAlone = true
      try {
        await lastTurn
        return await run()
      } finally {
        isRunningAlone = false
      }
    }
  }
}
