import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Forward, Quote } from 'lucide-react'
import type { SessionSummary } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Alert } from './layout.js'
import { Button, Dialog } from './primitives.js'

export interface MessageQuoteActions {
  targets: SessionSummary[]
  insert: (text: string, target?: SessionSummary) => void
}

function selectedAnswer(area: HTMLElement) {
  const selection = area.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const owner = (node instanceof Element ? node : node.parentElement)?.closest('.ha-quotable')
  if (!owner || !area.contains(owner)) return
  const text = selection.toString()
  if (!text.trim()) return
  const rect = range.getBoundingClientRect()
  const pane = area.closest('.ha-content')?.getBoundingClientRect()
  const top = Math.max(0, pane?.top ?? 0)
  const bottom = Math.min(window.innerHeight, pane?.bottom ?? window.innerHeight)
  if (rect.bottom <= top || rect.top >= bottom || rect.width === 0) return
  return { text, rect, top, bottom, left: pane?.left ?? 0, right: pane?.right ?? window.innerWidth }
}

/** Exposes a quote action only for a native selection wholly contained in a single answer. */
export function MessageQuoteAction({
  area,
  targets,
  insert,
}: MessageQuoteActions & {
  area: RefObject<HTMLDivElement | null>
}) {
  const { t, errorText } = useLocale()
  const toolbar = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<ReturnType<typeof selectedAnswer>>()
  const [choosing, setChoosing] = useState<string>()
  const [destination, setDestination] = useState('')
  const [error, setError] = useState<unknown>()
  useLayoutEffect(() => {
    const popup = toolbar.current
    if (!popup || !selection) return
    // The action labels and any inline error determine the actual size of the toolbar.
    const { rect, top, bottom, left, right } = selection
    popup.style.maxHeight = Math.max(0, bottom - top - 16) + 'px'
    popup.style.maxWidth = `min(20rem, ${Math.max(0, right - left - 16)}px)`
    const { width, height } = popup.getBoundingClientRect()
    const above = rect.top - height - 8
    const y = above >= top + 8 ? above : rect.bottom + 8
    popup.style.top = Math.max(top + 8, Math.min(y, bottom - height - 8)) + 'px'
    popup.style.left = Math.max(left + 8, Math.min(rect.left, right - width - 8)) + 'px'
  }, [selection, error, targets.length])
  useEffect(() => {
    const root = area.current
    if (!root || choosing !== undefined) return
    const doc = root.ownerDocument
    const refresh = () => {
      // Keyboard focus on the action may collapse the browser's selection before activation.
      if (toolbar.current?.contains(doc.activeElement)) return
      setSelection(selectedAnswer(root))
      setError(undefined)
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelection(undefined)
    }
    doc.addEventListener('selectionchange', refresh)
    doc.addEventListener('scroll', refresh, true)
    window.addEventListener('resize', refresh)
    doc.addEventListener('keydown', dismiss)
    return () => {
      doc.removeEventListener('selectionchange', refresh)
      doc.removeEventListener('scroll', refresh, true)
      window.removeEventListener('resize', refresh)
      doc.removeEventListener('keydown', dismiss)
    }
  }, [area, choosing])
  function finish(text: string, target?: SessionSummary) {
    try {
      insert(text, target)
      area.current?.ownerDocument.getSelection()?.removeAllRanges()
      setSelection(undefined)
      setChoosing(undefined)
      setError(undefined)
    } catch (reason) {
      setError(reason)
    }
  }
  if (choosing !== undefined) {
    const target = targets.find((item) => item.id === destination)
    return (
      <Dialog
        open
        title={t('quoteOther')}
        onOpenChange={(open) => {
          if (!open) {
            setChoosing(undefined)
            setError(undefined)
          }
        }}
      >
        <div className="ha-dialog-body ha-quote-destination">
          <blockquote>{choosing}</blockquote>
          <select
            aria-label={t('quoteTarget')}
            value={target?.id ?? ''}
            onChange={(e) => {
              setDestination(e.target.value)
              setError(undefined)
            }}
          >
            <option value="" disabled>
              {t('quoteTarget')}
            </option>
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.mode === 'work' || item.work ? 'Work' : 'Chat'} · {item.title}
              </option>
            ))}
          </select>
          {error !== undefined && <Alert>{errorText(error)}</Alert>}
          <Button type="button" disabled={!target} onClick={() => target && finish(choosing, target)}>
            {t('quoteDraft')}
          </Button>
        </div>
      </Dialog>
    )
  }
  if (!selection) return null
  return (
    <div ref={toolbar} className="ha-quote-selection">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => finish(selection.text)}
      >
        <Quote />
        {t('quoteDraft')}
      </Button>
      {targets.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={t('quoteOther')}
          aria-label={t('quoteOther')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setChoosing(selection.text)
            setDestination('')
            setSelection(undefined)
            setError(undefined)
          }}
        >
          <Forward />
        </Button>
      )}
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
    </div>
  )
}
