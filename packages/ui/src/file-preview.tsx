import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { WorkspacePreview } from '@lohu/protocol'
import { ArrowLeft, Download, RefreshCw } from 'lucide-react'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'
import { Markdown } from './markdown.js'
import { Button } from './primitives.js'
import type { FileHref } from './workspace-files.js'
const PdfPreview = lazy(() => import('./pdf-preview.js'))

export type ReadFilePreview = (
  path: string,
  offset: number,
  revision: string | undefined,
  signal: AbortSignal,
) => Promise<WorkspacePreview>

function htmlDocument(source: string) {
  // Template contents stay inert until active elements and navigation attributes are removed.
  const template = document.createElement('template')
  template.innerHTML = source
  const tags = new Set(
    'article aside section header footer main nav p div span br hr pre code blockquote em i strong b u sub sup small mark h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr td th figure figcaption a img details summary style'.split(
      ' ',
    ),
  )
  for (const el of template.content.querySelectorAll('*')) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(el.localName)) {
      el.remove()
      continue
    }
    for (const name of el.getAttributeNames()) {
      if (
        ['id', 'class', 'style', 'dir', 'lang', 'colspan', 'rowspan', 'alt', 'title', 'open'].includes(name)
      )
        continue
      if (
        el.localName === 'img' &&
        name === 'src' &&
        /^data:image\/(png|jpeg|gif|webp);base64,/i.test(el.getAttribute(name) ?? '')
      )
        continue
      el.removeAttribute(name)
    }
  }
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\"><style>body{overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>" +
    template.innerHTML
  )
}
function HtmlPreview({ source, title }: { source: string; title: string }) {
  const html = useMemo(() => htmlDocument(source), [source])
  return (
    <iframe className="ha-preview-html" sandbox="" srcDoc={html} title={title} referrerPolicy="no-referrer" />
  )
}

export function WorkspaceFilePreview({
  path,
  href,
  read,
  back,
  version,
}: {
  path: string
  href: FileHref
  read: ReadFilePreview
  back: () => void
  version?: string
}) {
  const { t, errorText } = useLocale()
  const [paging, setPaging] = useState<{ version?: string; offsets: number[]; revision?: string }>()
  const offsets = paging?.version === version && paging ? paging.offsets : [0]
  const revision = paging?.version === version ? paging?.revision : undefined
  const [pdfPage, setPdfPage] = useState(1)
  const [source, setSource] = useState(false)
  const [result, setResult] = useState<{ key: string; data?: WorkspacePreview; error?: unknown }>()
  const [reload, setReload] = useState(0)
  const offset = offsets.at(-1)!
  const key = JSON.stringify([path, version, offset, revision, reload])
  const data = result?.key === key ? result.data : undefined
  const error = result?.key === key ? result.error : undefined
  useEffect(() => {
    const controller = new AbortController()
    read(path, offset, revision, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) setResult({ key, data: page })
      },
      (reason) => {
        if (!controller.signal.aborted) setResult({ key, error: reason })
      },
    )
    return () => controller.abort()
  }, [path, offset, revision, key, read])
  function resource(download = false) {
    const url = new URL(href(path, download), window.location.href)
    if (data) url.searchParams.set('revision', data.revision)
    if (!download && data?.kind === 'image') url.searchParams.set('image', '1')
    return url.href
  }
  return (
    <section className="ha-workspace-preview" aria-label={t('filePreview')}>
      <div className="ha-preview-toolbar">
        <Button size="sm" variant="ghost" onClick={back}>
          <ArrowLeft />
          {t('backToFiles')}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('refreshFilePreview')}
          onClick={() => {
            setPaging(undefined)
            setReload((v) => v + 1)
          }}
        >
          <RefreshCw />
        </Button>
        <a href={resource(true)} download aria-label={t('downloadNamedFile', { name: path })}>
          <Download />
        </a>
      </div>
      <h3>{path}</h3>
      {error !== undefined ? (
        <Alert>{errorText(error)}</Alert>
      ) : !data ? (
        <output>{t('filePreviewLoading')}</output>
      ) : (
        <>
          {(data.kind === 'html' || data.kind === 'markdown') && (
            <Button size="sm" variant="outline" aria-pressed={source} onClick={() => setSource(!source)}>
              {t('fileSource')}
            </Button>
          )}
          {data.kind === 'pdf' ? (
            <Suspense fallback={<output>{t('filePreviewLoading')}</output>}>
              <PdfPreview key={resource()} url={resource()} title={path} page={pdfPage} onPage={setPdfPage} />
            </Suspense>
          ) : data.kind === 'image' ? (
            <img
              className="ha-preview-image"
              src={resource()}
              alt={path}
              onError={() => setResult({ key, data, error: new Error(t('filePreviewFailed')) })}
            />
          ) : data.kind === 'binary' ? (
            <p>{t('fileDownloadHint')}</p>
          ) : data.kind === 'html' && !source ? (
            <HtmlPreview source={data.text ?? ''} title={path} />
          ) : data.kind === 'markdown' && !source ? (
            <Markdown>{data.text ?? ''}</Markdown>
          ) : (
            <pre className="ha-file-code">{data.text || t('fileEmpty')}</pre>
          )}
          {(offsets.length > 1 || data.next !== undefined) && (
            <div className="ha-preview-pages">
              <Button
                size="sm"
                variant="outline"
                disabled={offsets.length === 1}
                onClick={() => setPaging({ version, offsets: offsets.slice(0, -1), revision: data.revision })}
              >
                {t('filePrevPage')}
              </Button>
              <output>{t('filePage', { page: offsets.length })}</output>
              <Button
                size="sm"
                variant="outline"
                disabled={data.next === undefined}
                onClick={() => {
                  if (data.next !== undefined) {
                    setPaging({ version, offsets: [...offsets, data.next], revision: data.revision })
                  }
                }}
              >
                {t('fileNextPage')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
