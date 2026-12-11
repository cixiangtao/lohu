import { useCallback, useSyncExternalStore } from 'react'

const changes = new EventTarget()
const unsaved = new Map<string, string>()

function read(key: string) {
  const fallback = unsaved.get(key)
  if (fallback !== undefined) return fallback
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

type DraftUpdate = string | ((current: string) => string)

/** Update the latest version even when the target conversation is open in another tab. */
export function updateStoredDraft(key: string, next: DraftUpdate) {
  const text = typeof next === 'string' ? next : next(read(key))
  try {
    if (text) localStorage.setItem(key, text)
    else localStorage.removeItem(key)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, text)
  }
  changes.dispatchEvent(new Event(key))
}

/** Each draft has its own storage key so editing another conversation or tab cannot replace it. */
export function useStoredDraft(key: string) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const changed = (event: StorageEvent) => {
        if (event.key !== key && event.key !== null) return
        unsaved.delete(key)
        notify()
      }
      changes.addEventListener(key, notify)
      window.addEventListener('storage', changed)
      return () => {
        changes.removeEventListener(key, notify)
        window.removeEventListener('storage', changed)
      }
    },
    [key],
  )
  const value = useSyncExternalStore(subscribe, () => read(key))
  const update = useCallback((next: DraftUpdate) => updateStoredDraft(key, next), [key])
  return [value, update] as const
}
