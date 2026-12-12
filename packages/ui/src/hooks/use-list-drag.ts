import { useRef, type DragEvent, type HTMLAttributes } from 'react'

/** Only accept a source that is still visible in the same group. A drop never changes membership. */
export function useListDrag(move?: (source: string, target: string, after: boolean) => void) {
  const source = useRef<{ id: string; group: string }>(null)
  const marker = useRef<HTMLElement>(null)
  function clear() {
    if (marker.current) delete marker.current.dataset.drop
    marker.current = null
  }
  function placement(event: DragEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientY > rect.top + rect.height / 2
  }
  return (id: string, group: string, items: { id: string }[]): HTMLAttributes<HTMLElement> => {
    if (!move || items.length < 2) return {}
    function accepted() {
      const from = source.current
      if (from && from.group === group && from.id !== id && items.some((item) => item.id === from.id))
        return from.id
    }
    return {
      draggable: true,
      onDragStart(event) {
        source.current = { id, group }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-lohu-row', id)
      },
      onDragOver(event) {
        if (!accepted()) return
        event.preventDefault()
        if (marker.current !== event.currentTarget) clear()
        marker.current = event.currentTarget
        marker.current.dataset.drop = placement(event) ? 'after' : 'before'
      },
      onDragLeave(event) {
        if (event.currentTarget === marker.current) clear()
      },
      onDrop(event) {
        const from = accepted()
        if (!from) return
        event.preventDefault()
        clear()
        source.current = null
        move(from, id, placement(event))
      },
      onDragEnd() {
        clear()
        source.current = null
      },
    }
  }
}
