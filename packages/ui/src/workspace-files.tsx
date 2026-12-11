import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Download, FileText, Folder, RefreshCw } from 'lucide-react'
import type { WorkspaceEntry } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Button } from './primitives.js'
import { Alert } from './layout.js'

export type FileHref = (path: string, download?: boolean) => string
type BrowserProps = { list: (path: string, signal: AbortSignal) => Promise<WorkspaceEntry[]>; href: FileHref }
function Directory({ path, list, href, version }: { path: string; version: number } & BrowserProps) {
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
                {active && <Directory path={child} list={list} href={href} version={version} />}
              </>
            ) : (
              <div className="ha-file-row">
                <a href={href(child)} target="_blank" rel="noopener noreferrer">
                  <FileText />
                  {name}
                </a>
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
export function WorkspaceFiles(props: BrowserProps) {
  const { t } = useLocale()
  const [version, refresh] = useState(0)
  return (
    <section className="ha-file-tree" aria-label={t('workspaceFiles')}>
      <Button size="sm" variant="ghost" onClick={() => refresh((v) => v + 1)}>
        <RefreshCw />
        {t('refreshFiles')}
      </Button>
      <Directory {...props} path="." version={version} />
    </section>
  )
}
