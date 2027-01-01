import type { SyncPart } from '../part'
import { botsPart } from './bots'
import { memoryPart } from './memory'
import { pluginsPart } from './plugins'
import { settingsPart } from './settings'
import { shortcutsPart } from './shortcuts'
import { skillsPart } from './skills'

export const parts: SyncPart[] = [settingsPart, shortcutsPart, pluginsPart, botsPart, skillsPart, memoryPart]
