import { chmod, copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

import { PART_IDS, type PartId } from '../../protocol'
import {
  hasErrorCode,
  isInside,
  isRecord,
  parseJson,
  PRIVATE_FILE_MODE,
  PRIVATE_FOLDER_MODE,
  readTextFile,
  writeFileAtomic
} from '../safety'
import type { Base } from './compare'

const FOLDER_NAME = '.gh44-orca-sync'
const BASE_VERSION = 1
const KEPT_BACKUPS = 10
const BACKUP_NAME = /^\d{4}-\d{2}-\d{2}T[\d-]+Z(?:-\d+)?$/

/** What both sides held at the last sync, per part and key. */
export type Bases = Map<PartId, Map<string, Base>>

export type DataFolder = {
  clonePath: string
  prepare: () => Promise<void>
  /** Empty when the saved ones belong to another repo. */
  readBases: (repo: string) => Promise<Bases>
  writeBases: (params: { repo: string; bases: Bases }) => Promise<void>
  /** Forgets the clone and the bases; backups stay. */
  forget: () => Promise<void>
  backUp: (params: { paths: string[]; now: Date }) => Promise<void>
}

export function createDataFolder(home: string): DataFolder {
  const root = join(home, FOLDER_NAME)
  const basePath = join(root, 'base.json')
  const backupsPath = join(root, 'backups')

  async function prepare(): Promise<void> {
    await mkdir(root, { recursive: true, mode: PRIVATE_FOLDER_MODE })
    await chmod(root, PRIVATE_FOLDER_MODE)
  }

  async function readBases(repo: string): Promise<Bases> {
    const file = await readTextFile(basePath)
    const saved = file.status === 'ok' ? parseJson(file.text) : null
    if (!isRecord(saved) || saved.version !== BASE_VERSION || saved.repo !== repo || !isRecord(saved.parts)) {
      return new Map()
    }
    const { parts } = saved
    return new Map(PART_IDS.map((id) => [id, readPartBases(parts[id])]))
  }

  async function writeBases({ repo, bases }: { repo: string; bases: Bases }): Promise<void> {
    await prepare()
    const parts = Object.fromEntries(
      [...bases].map(([id, items]) => [
        id,
        Object.fromEntries([...items].map(([key, base]) => [key, base.here === base.repo ? base.here : base]))
      ])
    )
    const data = `${JSON.stringify({ version: BASE_VERSION, repo, parts }, null, 2)}\n`
    await writeFileAtomic({ path: basePath, data, mode: PRIVATE_FILE_MODE })
  }

  async function forget(): Promise<void> {
    await rm(join(root, 'repo'), { recursive: true, force: true })
    await rm(basePath, { force: true })
  }

  async function backUp({ paths, now }: { paths: string[]; now: Date }): Promise<void> {
    await prepare()
    const folder = await createBackupFolder({ backupsPath, now })
    for (const path of new Set(paths)) {
      const inner = isInside({ root: home, path })
        ? relative(home, path)
        : join('outside-home', path.replace(/^[A-Za-z]:/, ''))
      await copyIfThere({ from: path, to: join(folder, inner) })
    }
    await removeOldBackups(backupsPath)
  }

  return { clonePath: join(root, 'repo'), prepare, readBases, writeBases, forget, backUp }
}

function readPartBases(value: unknown): Map<string, Base> {
  if (!isRecord(value)) return new Map()
  return new Map(
    Object.entries(value).flatMap(([key, base]): [string, Base][] => {
      if (typeof base === 'string') return [[key, { here: base, repo: base }]]
      const isPair = isRecord(base) && typeof base.here === 'string' && typeof base.repo === 'string'
      return isPair ? [[key, { here: String(base.here), repo: String(base.repo) }]] : []
    })
  )
}

async function createBackupFolder({ backupsPath, now }: { backupsPath: string; now: Date }): Promise<string> {
  await mkdir(backupsPath, { recursive: true, mode: PRIVATE_FOLDER_MODE })
  const name = now.toISOString().replaceAll(/[:.]/g, '-')
  for (let copy = 1; ; copy += 1) {
    const folder = join(backupsPath, copy === 1 ? name : `${name}-${copy}`)
    try {
      await mkdir(folder, { mode: PRIVATE_FOLDER_MODE })
      return folder
    } catch (error) {
      if (!hasErrorCode({ error, code: 'EEXIST' })) throw error
    }
  }
}

async function copyIfThere({ from, to }: { from: string; to: string }): Promise<void> {
  await mkdir(dirname(to), { recursive: true, mode: PRIVATE_FOLDER_MODE })
  try {
    await copyFile(from, to)
  } catch (error) {
    if (!hasErrorCode({ error, code: 'ENOENT' })) throw error
  }
}

async function removeOldBackups(backupsPath: string): Promise<void> {
  const names = (await readdir(backupsPath)).filter((name) => BACKUP_NAME.test(name)).toSorted()
  for (const name of names.slice(0, -KEPT_BACKUPS)) {
    await rm(join(backupsPath, name), { recursive: true, force: true })
  }
}
