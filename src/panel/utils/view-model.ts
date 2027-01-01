import type { Change, ChangeDirection, PartState, SettingsFileState } from '../../protocol'
import type { Busy, NotConnectedState, ReadyState, Tab } from '../types'

export type HeaderStatus = { kind: 'changes' | 'skipped'; count: number } | { kind: 'upToDate' }

export function getHeaderStatus({ changes, skips }: ReadyState): HeaderStatus {
  if (changes.length > 0) return { kind: 'changes', count: changes.length }
  if (skips.length > 0) return { kind: 'skipped', count: skips.length }
  return { kind: 'upToDate' }
}

export function getTickedIds({
  changes,
  untickedItemIds
}: {
  changes: Change[]
  untickedItemIds: string[]
}): string[] {
  const unticked = new Set(untickedItemIds)
  return changes.filter((change) => !unticked.has(change.itemId)).map((change) => change.id)
}

export type PrimaryAction = { kind: 'apply'; count: number } | { kind: 'review' } | { kind: 'check' }

type PrimaryActionInput = { app: ReadyState; tab: Tab; untickedItemIds: string[] }

export function getPrimaryAction({ app, tab, untickedItemIds }: PrimaryActionInput): PrimaryAction {
  if (app.changes.length === 0) return { kind: 'check' }
  if (tab !== 'changes') return { kind: 'review' }
  return { kind: 'apply', count: getTickedIds({ changes: app.changes, untickedItemIds }).length }
}

export type PartCount = { kind: 'all'; count: number } | { kind: 'some'; on: number; total: number }

export function getPartCount({ count, groups }: PartState): PartCount {
  const on = groups.filter((group) => group.isOn).length
  return on === groups.length ? { kind: 'all', count } : { kind: 'some', on, total: groups.length }
}

/** The parts with the switch that is being saved already in its new place. */
export function getAppliedParts({ parts, busy }: { parts: PartState[]; busy: Busy | null }): PartState[] {
  if (busy?.kind !== 'selection') return parts
  const { part: partId, group: groupId, isOn } = busy.selection
  return parts.map((part) => {
    if (part.id !== partId) return part
    if (groupId === undefined) return { ...part, isOn }
    const groups = part.groups.map((group) => (group.id === groupId ? { ...group, isOn } : group))
    return { ...part, groups }
  })
}

export type SettingsFileView = {
  action: 'turnOn' | 'turnOff' | null
  steps: string[]
  hasDot: boolean
  canCheck: boolean
}

export function getSettingsFileView(file: SettingsFileState): SettingsFileView {
  const isOff = file.status === 'off'
  const isManual = file.control === 'manual'
  return {
    action: isManual ? null : getSettingsFileAction(file),
    steps: isManual && file.status !== 'on' ? file.steps : [],
    hasDot: isOff || file.shouldRestart,
    // Before the restart a check would only find the old state.
    canCheck: file.status !== 'on' && !file.shouldRestart
  }
}

function getSettingsFileAction({
  status,
  isManaged,
  shouldRestart
}: SettingsFileState): SettingsFileView['action'] {
  // Still off after a restart: the login file did not work, so it has to be added again.
  const hasStoppedWorking = status === 'off' && !shouldRestart
  if (isManaged && !hasStoppedWorking) return 'turnOff'
  return status === 'on' ? null : 'turnOn'
}

type NameDraftInput = { app: NotConnectedState; nameDraft: string | null }

export function getNameDraft({ app, nameDraft }: NameDraftInput): string {
  if (nameDraft !== null) return nameDraft
  const isTaken = app.found?.fullName === `${app.login}/${app.suggestedName}`
  return isTaken ? '' : app.suggestedName
}

type UploadInput = { part: PartState; settingsFile: SettingsFileState }

export const isUploadPaused = ({ part, settingsFile }: UploadInput): boolean =>
  part.id === 'settings' && part.isOn && settingsFile.status !== 'on'

/** Orca reads shortcuts only when it starts. */
export function hasNewShortcuts({ applied, app }: { applied: Change[]; app: ReadyState }): boolean {
  const leftItemIds = new Set(app.changes.map((change) => change.itemId))
  const failedLabels = new Set(
    app.skips
      .filter((skip) => skip.part === 'shortcuts' && skip.reason === 'failed')
      .map((skip) => skip.label)
  )
  return applied.some(
    ({ part, direction, itemId, label }) =>
      part === 'shortcuts' && direction !== 'up' && !leftItemIds.has(itemId) && !failedLabels.has(label)
  )
}

export type ChangeGroup = { direction: ChangeDirection; changes: Change[] }

/** One list per direction. A new direction breaks the build here instead of being applied unseen. */
export function getChangeGroups(changes: Change[]): ChangeGroup[] {
  const groups: Record<ChangeDirection, Change[]> = { down: [], up: [], both: [] }
  for (const change of changes) groups[change.direction].push(change)
  return [
    { direction: 'down' as const, changes: groups.down },
    { direction: 'up' as const, changes: groups.up },
    { direction: 'both' as const, changes: groups.both }
  ].filter((group) => group.changes.length > 0)
}
