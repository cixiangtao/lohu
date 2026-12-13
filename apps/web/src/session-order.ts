import { useEffect, useMemo } from 'react'
import type { Mode, SessionSummary } from '@lohu/protocol'
import { useStoredDraft } from './drafts'

function savedIds(raw: string): string[] | undefined {
  if (!raw) return
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value) && value.every((id) => typeof id === 'string')) return value
  } catch {
    // Fall back to recent activity if a saved layout cannot be read.
  }
}

/** Keep one sequence per mode, including rows temporarily hidden by grouping or archiving. */
export function useSessionOrder(mode: Mode, items: SessionSummary[]) {
  const [layout, setLayout] = useStoredDraft('lohu.sessionLayout.' + mode)
  const [raw, save] = useStoredDraft('lohu.sessionOrder.' + mode)
  const saved = useMemo(() => savedIds(raw), [raw])
  const ordered = useMemo(() => {
    if (!saved) return items.toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const remaining = new Map(items.map((item) => [item.id, item]))
    const known: SessionSummary[] = []
    for (const id of saved) {
      const item = remaining.get(id)
      if (item) {
        known.push(item)
        remaining.delete(id)
      }
    }
    return [...remaining.values(), ...known]
  }, [items, saved])

  useEffect(() => {
    if (!saved || !items.length) return
    const known = new Set(saved)
    const added = items.filter((item) => !known.has(item.id))
    if (added.length) {
      const updated = JSON.stringify([...added.map((item) => item.id), ...saved])
      save((latest) => (latest === raw ? updated : latest))
    }
  }, [items, raw, saved, save])

  function move(source: string, target: string, after: boolean) {
    const ids = ordered.map((item) => item.id)
    if (source === target || !ids.includes(source) || !ids.includes(target)) return
    ids.splice(ids.indexOf(source), 1)
    ids.splice(ids.indexOf(target) + Number(after), 0, source)
    save(JSON.stringify(ids))
  }
  return {
    ordered,
    view: {
      flat: layout === 'flat',
      manual: !!saved,
      setFlat: (flat: boolean) => setLayout(flat ? 'flat' : ''),
      setManual: (manual: boolean) => save(manual ? JSON.stringify(ordered.map((item) => item.id)) : ''),
      move,
    },
  }
}
