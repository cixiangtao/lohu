import type { ComputerAccess, WorkAccess } from '@lohu/protocol'
import { extensionStore, readExtensionSettings } from './extension-store.ts'

/** Older hosts and desktop-only approval cards share this file with the Work setting. */
export async function openComputerAccess(path: string) {
  const saved = await readExtensionSettings(path)
  let initial: WorkAccess = 'ask'
  if (saved && typeof saved === 'object' && 'access' in saved && saved.access === 'full') {
    if (!('scope' in saved)) initial = 'desktop'
    else if (saved.scope === 'work') initial = 'full'
  }
  const store = extensionStore<WorkAccess>(path, initial, (access) => ({
    access: access === 'ask' ? 'ask' : 'full',
    ...(access === 'full' && { scope: 'work' }),
  }))
  return {
    read: (): ComputerAccess => (store.read() === 'ask' ? 'ask' : 'full'),
    write: (access: ComputerAccess) =>
      store.update((current) => {
        if (access === 'ask') return 'ask'
        return current === 'ask' ? 'desktop' : current
      }),
    work: {
      read: store.read,
      write: (access: WorkAccess) => store.update(() => access),
    },
  }
}
