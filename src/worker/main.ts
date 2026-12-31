import type { OrcaWorkerApi } from 'orca/worker'

import { createSyncContext } from './context'
import { createEngine, registerRequests } from './engine'
import { parts } from './parts'
import { probeSettingsFile, readSettingsFileState, setSettingsFile } from './settings-file'

export default function activate(orca: OrcaWorkerApi): void {
  const context = createSyncContext(orca)
  const settingsFile = { read: readSettingsFileState, probe: probeSettingsFile, set: setSettingsFile }
  registerRequests({ orca, engine: createEngine({ context, parts, settingsFile }) })
  orca.log('gh44 Orca Sync started')
}
