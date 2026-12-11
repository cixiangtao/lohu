import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Download, FileText, Folder, RefreshCw } from 'lucide-react'
import type { WorkspaceEntry } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Button } from './primitives.js'
import { Alert } from './layout.js'
import { WorkspaceFilePreview, type ReadFilePreview } from './file-preview.js'

export type FileHref = (path: string, download?: boolean) => string
type BrowserProps = {
  list: (path: string, signal: AbortSignal) => Promise<WorkspaceEntry[]>
  href: FileHref
  onPreview?: (path: string) => void
}

/** Preserve native open-in-new-tab behavior for modified clicks. */
export function WorkspaceFileLink({
  path,
  href,
  onPreview,
  children,
}: {
  path: string
  href: FileHref
  onPreview?: (path: string) => void
  children: ReactNode
}) {
  return (
    <a
      href={href(path)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        if (
          !onPreview ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return
        event.preventDefault()
        onPreview(path)
      }}
    >
      {children}
    </a>
  )
}

function Directory({
  path,
  list,
  href,
  version,
  onPreview,
}: { path: string; version: number } & BrowserProps) {
  const { t, errorText } = useLocale()
  const [entries, setEntries] = useState<WorkspaceEntry[]>()
  const [error, setError] = useState<unknown>()
  const [expanded, setExpanded] = useState<string[]>([])
  useEffect(() => {
    const controller = new AbortController()
    list(path, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) {
          setError(undefined)
          setEntries(items)
        }
      },
      (reason) => {
        if (!controller.signal.aborted) setError(reason)
      },
    )
    return () => controller.abort()
  }, [path, list, version])
  if (error !== undefined) return <Alert>{errorText(error)}</Alert>
  if (!entries) return <output>{t('filesLoading')}</output>
  if (!entries.length) return <p>{t('filesEmpty')}</p>
  return (
    <ul>
      {entries.map(({ name, kind }) => {
        const child = path === '.' ? name : path + '/' + name
        const active = expanded.includes(name)
        return (
          <li key={name}>
            {kind === 'directory' ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={active}
                  onClick={() =>
                    setExpanded((current) =>
                      active ? current.filter((n) => n !== name) : [...current, name],
                    )
                  }
                >
                  {active ? <ChevronDown /> : <ChevronRight />}
                  <Folder />
                  {name}
                </Button>
                {active && (
                  <Directory path={child} list={list} href={href} version={version} onPreview={onPreview} />
                )}
              </>
            ) : (
              <div className="ha-file-row">
                <WorkspaceFileLink path={child} href={href} onPreview={onPreview}>
                  <FileText />
                  {name}
                </WorkspaceFileLink>
                <a href={href(child, true)} download={name} aria-label={t('downloadNamedFile', { name })}>
                  <Download />
                </a>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
export function WorkspaceFiles({
  selected,
  onBack,
  readPreview,
  previewKey,
  ...props
}: BrowserProps & {
  selected?: string
  onBack?: () => void
  readPreview?: ReadFilePreview
  previewKey?: string
}) {
  const { t } = useLocale()
  const [version, refresh] = useState(0)
  return (
    <section className="ha-file-tree" aria-label={t('workspaceFiles')}>
      <div hidden={Boolean(selected && onBack && readPreview)}>
        <Button size="sm" variant="ghost" onClick={() => refresh((v) => v + 1)}>
          <RefreshCw />
          {t('refreshFiles')}
        </Button>
        <Directory {...props} path="." version={version} />
      </div>
      {selected && onBack && readPreview && (
        <WorkspaceFilePreview
          key={selected}
          version={previewKey}
          path={selected}
          href={props.href}
          read={readPreview}
          back={onBack}
        />
      )}
    </section>
  )
}
