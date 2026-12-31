import type { StopReason } from '../protocol'
import type { Busy } from './types'
import type { ErrorCode } from './utils/errors'

export const errorMessages: Record<ErrorCode, { text: string; canCheck: boolean }> = {
  invalid_name: {
    text: 'That name does not work. Use letters, numbers, dots, dashes or underscores, without spaces.',
    canCheck: false
  },
  repo_exists: {
    text: 'You already have a repo with this name. Pick another name, or use the repo you already have.',
    canCheck: false
  },
  repo_not_private: {
    text: 'That repo is public. Make it private on GitHub, or pick another one.',
    canCheck: false
  },
  repo_has_pages: {
    text: 'That repo has a GitHub Pages site, which can be public. Turn Pages off on GitHub, or pick another repo.',
    canCheck: false
  },
  repo_not_empty: {
    text: 'That repo already holds other files. Pick an empty one, or the one Orca Sync already uses.',
    canCheck: false
  },
  repo_not_found: {
    text: 'GitHub cannot find that repo. Check the spelling, and that this account can open it.',
    canCheck: false
  },
  stale_check: {
    text: 'The list changed since you opened it, so nothing was applied. Look it over, then apply again.',
    canCheck: false
  },
  busy: { text: 'Another sync is still running. Wait a moment, then check again.', canCheck: true },
  git_failed: {
    text: 'Git could not finish with GitHub. Check your connection, then check again.',
    canCheck: true
  },
  not_supported: {
    text: 'This computer cannot do that from here. Do this step by hand.',
    canCheck: false
  },
  settings_file_failed: {
    text: 'The settings file could not be changed. Check again, then try once more.',
    canCheck: true
  },
  timeout: {
    text: 'This is taking longer than expected and may still be running. Check again in a minute.',
    canCheck: true
  },
  unavailable: {
    text: 'The sync plugin is not running. Check again, or turn the plugin off and on in Orca.',
    canCheck: true
  },
  unknown: {
    text: 'Something went wrong. Check again, and restart Orca if it keeps happening.',
    canCheck: true
  }
}

export const stopMessages: Record<StopReason, { title: string; help: string }> = {
  public: {
    title: 'This repo is public',
    help: 'Nothing syncs while anyone can read it. Make it private on GitHub, then check again.'
  },
  publicPages: {
    title: 'This repo has a GitHub Pages site',
    help: 'The site can be public even when the repo is private. Turn Pages off on GitHub, then check again.'
  },
  moved: {
    title: 'This repo has a new owner or name',
    help: 'Nothing syncs until you confirm it. Choose "Use another repo" and connect it under its new name.'
  },
  unverified: {
    title: 'Cannot confirm this repo is private',
    help: 'Nothing syncs until GitHub confirms it. Check your connection, then check again.'
  },
  missing: {
    title: 'GitHub cannot find this repo',
    help: 'It was deleted or renamed, or this account cannot open it. Fix that on GitHub, or use another repo.'
  }
}

export function getBusyLabel(busy: Busy): string {
  switch (busy.kind) {
    case 'check':
      return 'Checking'
    case 'apply':
      return 'Applying'
    case 'create':
      return 'Creating'
    case 'connect':
      return 'Connecting'
    case 'disconnect':
      return 'Disconnecting'
    case 'selection':
      return 'Saving'
    case 'settingsFileCheck':
      return 'Checking'
    case 'settingsFile':
      return busy.isOn ? 'Turning on' : 'Turning off'
    default: {
      const unhandled: never = busy
      return unhandled
    }
  }
}

export const messages = {
  loading: 'Checking your setup',
  checking: 'Checking',
  checkAgain: 'Check again',
  cancel: 'Cancel',
  showFile: 'Show file',
  newShortcuts: 'Reopen Orca to use the new shortcuts.',
  openGitHub: 'Open GitHub',
  useAnotherRepo: 'Use another repo',
  openByHand: (url: string) => `Orca could not open the page. Open it in your browser: ${url}`,
  copyByHand: 'Copying did not work. Select the command and copy it by hand.',

  failed: { title: 'Could not check your setup' },

  signedOut: {
    title: 'Sign in to GitHub',
    help: 'Orca Sync uses the GitHub CLI. Run this in a terminal and follow the steps.',
    missingTitle: 'Install the GitHub CLI',
    missingHelp:
      'Orca Sync uses it to reach your private repo. Install it, then run this in a terminal to sign in.',
    getCli: 'Get the GitHub CLI',
    copy: 'Copy',
    copied: 'Copied',
    copyLabel: 'Copy the command'
  },

  setup: {
    title: 'Keep Orca the same everywhere',
    help: 'Your setup lives in a private GitHub repo you own.',
    name: 'Repo name',
    create: 'Create private repo',
    useExisting: 'Use a repo I already have',
    existingTitle: 'Use your own repo',
    existingHelp: 'It has to be private, and empty or already used by Orca Sync.',
    path: 'Repo, as owner/name',
    pathPlaceholder: 'owner/name',
    connect: 'Connect',
    createNew: 'Create a new repo',
    foundTitle: 'Found your setup',
    synced: (time: string) => `, synced ${time}`,
    back: 'Back'
  },

  stopped: {
    title: 'Sync stopped',
    details: {
      public: 'public',
      publicPages: 'has a site',
      moved: 'moved',
      unverified: 'not confirmed',
      missing: 'not found'
    } satisfies Record<StopReason, string>
  },

  header: {
    changes: ({ count, text }: { count: number; text: string }) =>
      `${text} ${count === 1 ? 'change' : 'changes'}`,
    skipped: (text: string) => `${text} skipped`,
    upToDate: 'Up to date',
    neverSynced: 'not synced yet',
    sync: 'Sync',
    apply: (text: string) => `Apply ${text}`
  },

  tabs: {
    label: 'Sync views',
    overview: 'Overview',
    changes: 'Changes',
    settings: 'Settings',
    needsYou: 'needs you'
  },

  overview: {
    sync: 'Sync',
    leftForYou: 'Left for you',
    memoryLock: 'Private: memory can hold personal notes',
    how: 'How',
    open: 'Open',
    hasWarning: 'Has a warning',
    notUploading: 'Not uploading yet'
  },

  changes: {
    down: 'To this computer',
    up: 'To the repo',
    both: 'Both ways',
    skipped: 'Skipped',
    conflict: 'Changed on both computers',
    secret: (line: string) => `Possible secret on line ${line}, so it stays here`,
    compare: 'Compare',
    here: 'This computer',
    repo: 'Repo',
    emptyValue: 'Nothing',
    solve:
      'To keep the repo version, change it here to match. To keep yours, change it on the other computer and sync there. Then check again.',
    allMatch: 'Everything matches.',
    restMatches: 'Everything else matches.',
    allOff: 'Every part is off. Turn one on in Overview to sync it.'
  },

  lines: {
    marks: { added: '+', removed: '-' },
    added: 'Added: ',
    removed: 'Removed: ',
    loading: 'Loading the lines',
    none: 'No lines to show.',
    hidden: ({ count, text }: { count: number; text: string }) =>
      `${text} more ${count === 1 ? 'line' : 'lines'}`,
    stale: 'This change is out of date. Check again to see the new one.',
    failed: 'The lines could not be loaded.',
    retry: 'Try again'
  },

  settings: {
    thisComputer: 'This computer',
    file: 'Orca settings file',
    on: 'On',
    off: "Off, so Settings can't sync",
    unknown: 'Not checked yet',
    restart: 'Quit and reopen Orca',
    check: 'Check',
    checkHelp: 'Orca renames one setting for a moment. Nothing else changes.',
    turnOn: 'Turn on',
    turnOff: 'Turn off',
    askTurnOn:
      'This adds a small login file to this computer, so Orca keeps its settings in a file. You can undo it here. Quit and reopen Orca afterwards.',
    confirmTurnOn: 'Add login file',
    isPrivate: 'Private',
    change: 'Change',
    askChange: 'This computer forgets the repo. The repo itself and your Orca setup stay as they are.',
    confirmChange: 'Disconnect',
    gitHub: 'GitHub',
    signedInAs: (login: string) => `Signed in as ${login}`
  }
} as const
