import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { AtSign, ChevronRight, FileText, Folder, MessagesSquare } from 'lucide-react'
import type { SessionSummary, WorkspaceFileReference } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Button } from './primitives.js'

export interface ComposerReferences {
  scope: string
  files: (query: string, signal: AbortSignal) => Promise<WorkspaceFileReference[]>
  sessions: Pick<SessionSummary, 'id' | 'title'>[]
  selectSession: (id: string) => void
}

function mentionAt(text: string, caret: number) {
  const match = /(?:^|\s)@(?:"((?:\\.|[^"\\\r\n])*)|([^\s"]*))$/u.exec(text.slice(0, caret))
  if (!match) return
  const quoted = match[1] !== undefined
  const tail = text.slice(caret)
  const rest = quoted ? /^(?:\\.|[^"\\\r\n])*"/u.exec(tail)?.[0] : /^[^\s"]*/u.exec(tail)?.[0]
  return {
    start: match.index + (match[0].startsWith('@') ? 0 : 1),
    end: caret + (rest?.length ?? 0),
    query: quoted ? match[1].replace(/\\(["\\])/gu, '$1') : match[2],
    quoted,
  }
}

type Option = WorkspaceFileReference | { kind: 'session'; path: string; id: string }

export function useComposerReferences({
  source,
  input,
  text,
  update,
  maxLength,
  disabled,
}: {
  source?: ComposerReferences
  input: RefObject<HTMLTextAreaElement | null>
  text: string
  update: (value: string) => void
  maxLength: number
  disabled: boolean
}) {
  const { t, errorText } = useLocale()
  const listId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState<{ scope: string; position: number }>()
  const [index, setIndex] = useState(0)
  const [notice, setNotice] = useState(false)
  const restore = useRef<{ value: string; caret: number }>(null)
  const active =
    source && !disabled && cursor?.scope === source.scope ? mentionAt(text, cursor.position) : undefined
  const query = active?.query
  const load = source?.files
  const [result, setResult] = useState<{
    load: ComposerReferences['files']
    query: string
    files: WorkspaceFileReference[]
    error?: unknown
  }>()
  useEffect(() => {
    if (!load || query === undefined) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void load(query, controller.signal).then(
        (files) => {
          if (!controller.signal.aborted) setResult({ load, query, files })
        },
        (error) => {
          if (!controller.signal.aborted) setResult({ load, query, files: [], error })
        },
      )
    }, 90)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [load, query])

  const listed = result?.query === query && result?.load === load ? result : undefined
  const options: Option[] = [...(listed?.files ?? [])]
  if (source && active && !active.quoted && !active.query.includes('/')) {
    for (const item of source.sessions) {
      if (item.title.toLowerCase().includes(active.query.toLowerCase()))
        options.push({ kind: 'session', path: item.title, id: item.id })
      if (options.length >= (listed?.files.length ?? 0) + 20) break
    }
  }
  const highlighted = Math.max(0, Math.min(index, options.length - 1))
  const optionId = (i: number) => listId + '-' + i
  const open = active !== undefined
  useLayoutEffect(() => {
    const popup = menu.current
    const composer = input.current?.closest('.ha-composer')
    const pane = composer?.closest('.ha-conversation')
    if (!open || !popup || !composer || !pane) return
    // The home composer can be near the top of a scrolling pane, unlike the chat composer.
    const viewport = window.visualViewport
    const position = () => {
      const bounds = pane.getBoundingClientRect()
      const anchor = composer.getBoundingClientRect()
      const top = viewport?.offsetTop ?? 0
      const bottom = top + (viewport?.height ?? window.innerHeight)
      // Leave an 8px gap on both the editor and the viewport side of the menu.
      const above = anchor.top - Math.max(top, bounds.top) - 16
      const below = Math.min(bottom, bounds.bottom) - anchor.bottom - 16
      const down = below > above
      popup.dataset.side = down ? 'bottom' : 'top'
      popup.style.setProperty('--anchor-height', anchor.height + 'px')
      popup.style.setProperty('--available-height', Math.max(0, below, above) + 'px')
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(composer)
    observer.observe(pane)
    pane.addEventListener('scroll', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      pane.removeEventListener('scroll', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [open, input])

  useLayoutEffect(() => {
    const popup = menu.current
    const row = popup?.querySelector('[aria-selected="true"]')
    if (!popup || !row) return
    // Keep keyboard navigation inside the list without scrolling the composer.
    const bounds = popup.getBoundingClientRect()
    const item = row.getBoundingClientRect()
    if (item.top < bounds.top) popup.scrollTop -= bounds.top - item.top
    else if (item.bottom > bounds.bottom) popup.scrollTop += item.bottom - bounds.bottom
  }, [query, highlighted, options.length])

  useLayoutEffect(() => {
    const next = restore.current
    if (!next || next.value !== text || !input.current) return
    restore.current = null
    input.current.focus()
    input.current.setSelectionRange(next.caret, next.caret)
  })
  function track(el: HTMLTextAreaElement) {
    if (!source || restore.current) return
    setNotice(false)
    if (el.selectionStart !== el.selectionEnd) return setCursor(undefined)
    // A selection event can follow an arrow key even when the caret did not move.
    if (cursor?.scope === source.scope && cursor.position === el.selectionStart && text === el.value) return
    setCursor({ scope: source.scope, position: el.selectionStart })
    setIndex(0)
  }
  function insert(start: number, end: number, addition: string, continuing: boolean) {
    if (!source) return
    const next = text.slice(0, start) + addition + text.slice(end)
    if (next.length > maxLength) {
      setNotice(true)
      return
    }
    const caret = start + addition.length
    restore.current = { value: next, caret }
    update(next)
    setCursor(continuing ? { scope: source.scope, position: caret } : undefined)
    setIndex(0)
    setNotice(false)
  }
  function choose(item: Option, drill = false) {
    if (!active || !source) return
    if (item.kind === 'session') {
      insert(active.start, active.end, '', false)
      source.selectSession(item.id)
      return
    }
    const path = item.path + (item.kind === 'directory' ? '/' : '')
    let spelling = active.quoted || /[\s"]/u.test(path) ? JSON.stringify(path) : path
    if (drill && spelling.startsWith('"')) spelling = spelling.slice(0, -1)
    const gap = !drill && !/^\s/u.test(text.slice(active.end)) ? ' ' : ''
    insert(active.start, active.end, '@' + spelling + gap, drill)
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!active || event.nativeEvent.isComposing || event.keyCode === 229) return false
    if (event.key === 'Escape') setCursor(undefined)
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setIndex((highlighted + delta + options.length) % (options.length || 1))
    } else if (
      (event.key === 'Enter' && !event.shiftKey) ||
      (event.key === 'Tab' && !event.shiftKey && options[highlighted]?.kind === 'directory')
    ) {
      if (listed && options[highlighted]) choose(options[highlighted], event.key === 'Tab')
      else if (listed) {
        setCursor(undefined)
        return false
      }
    } else return false
    event.preventDefault()
    return true
  }
  return {
    track,
    onKeyDown,
    dismiss: () => {
      setCursor(undefined)
      setResult(undefined)
    },
    controls: active ? listId : undefined,
    selected: active && options.length ? optionId(highlighted) : undefined,
    trigger: source && (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('insertReference')}
        title={t('insertReference')}
        aria-expanded={!!active}
        aria-controls={active ? listId : undefined}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (active) {
            setCursor(undefined)
            input.current?.focus()
            return
          }
          const el = input.current
          if (!el) return
          const start = el.selectionStart
          insert(start, el.selectionEnd, (start && !/\s/u.test(text[start - 1]) ? ' ' : '') + '@', true)
        }}
      >
        <AtSign aria-hidden="true" />
      </Button>
    ),
    menu: active && (
      <div ref={menu} className="ha-reference-menu">
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- Arrow keys in the textarea navigate the rows of this two-action grid. */}
        <table id={listId} role="grid" aria-label={t('referenceOptions')}>
          <tbody>
            {options.map((item, i) => (
              <tr
                id={optionId(i)}
                aria-selected={i === highlighted}
                className="ha-reference-row"
                key={item.kind === 'session' ? 's:' + item.id : 'f:' + item.path}
              >
                <td>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(item)}
                  >
                    {item.kind === 'directory' ? (
                      <Folder />
                    ) : item.kind === 'file' ? (
                      <FileText />
                    ) : (
                      <MessagesSquare />
                    )}
                    <span>
                      {item.path}
                      {item.kind === 'directory' ? '/' : ''}
                    </span>
                  </Button>
                </td>
                <td>
                  {item.kind === 'directory' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      tabIndex={-1}
                      aria-label={t('browseReferenceFolder', { name: item.path })}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => choose(item, true)}
                    >
                      <ChevronRight />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {(!listed || listed.error !== undefined || !options.length) && (
          <output>
            {!listed
              ? t('filesLoading')
              : listed.error !== undefined
                ? errorText(listed.error)
                : t('noReferences')}
          </output>
        )}
      </div>
    ),
    notice: notice && <output role="alert">{t('referenceTooLong', { max: maxLength })}</output>,
  }
}
