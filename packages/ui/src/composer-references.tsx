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
  useEffect(() => {
    if (query !== undefined && options.length)
      document.getElementById(listId + '-' + highlighted)?.scrollIntoView({ block: 'nearest' })
  }, [query, highlighted, options.length, listId])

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
      <div className="ha-reference-menu">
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
