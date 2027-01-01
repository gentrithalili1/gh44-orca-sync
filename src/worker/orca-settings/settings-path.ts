import { join } from 'node:path'

export function getSettingsPath(home: string): string {
  return join(home, '.orca', 'settings.json')
}
