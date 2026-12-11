import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { Button } from './primitives.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'

GlobalWorkerOptions.workerSrc = worker

/** Render one page at a time; the loading task owns the PDF worker and network requests. */
export default function PdfPreview({
  url,
  title,
  page,
  onPage,
}: {
  url: string
  title: string
  page: number
  onPage: (page: number) => void
}) {
  const { t } = useLocale()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const pageNumber = pdf ? Math.min(page, pdf.numPages) : page
  const [failed, setFailed] = useState(false)
  const [rendered, setRendered] = useState(0)
  useEffect(() => {
    let live = true
    const base = new URL('/assets/pdf/', window.location.href).href
    const task = getDocument({
      url,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      iccUrl: base + 'iccs/',
    })
    task.promise.then(
      (doc) => {
        if (live) setPdf(doc)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
      void task.destroy().catch(() => undefined)
    }
  }, [url])
  useEffect(() => {
    if (!pdf) return
    let live = true
    let render: RenderTask | undefined
    async function draw(doc: PDFDocumentProxy) {
      const page = await doc.getPage(pageNumber)
      if (!live || !canvas.current) return
      const target = canvas.current
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(2, 1400 / base.width, 2000 / base.height)
      const viewport = page.getViewport({ scale })
      target.width = Math.ceil(viewport.width)
      target.height = Math.ceil(viewport.height)
      render = page.render({ canvas: target, viewport })
      await render.promise
      if (live) setRendered(pageNumber)
    }
    void draw(pdf).catch(() => {
      if (live) setFailed(true)
    })
    return () => {
      live = false
      render?.cancel()
    }
  }, [pdf, pageNumber])
  if (failed) return <Alert>{t('filePreviewFailed')}</Alert>
  return (
    <>
      <div className="ha-preview-pages">
        <Button
          size="sm"
          variant="outline"
          disabled={!pdf || pageNumber === 1}
          onClick={() => onPage(pageNumber - 1)}
        >
          {t('filePrevPage')}
        </Button>
        <output>
          {pdf ? t('filePageCount', { page: pageNumber, total: pdf.numPages }) : t('filePreviewLoading')}
        </output>
        <Button
          size="sm"
          variant="outline"
          disabled={!pdf || pageNumber >= pdf.numPages}
          onClick={() => onPage(pageNumber + 1)}
        >
          {t('fileNextPage')}
        </Button>
      </div>
      <canvas
        ref={canvas}
        className="ha-preview-pdf"
        aria-label={t('pdfPage', { name: title, page: pageNumber })}
        aria-busy={rendered !== pageNumber}
      >
        {t('pdfPage', { name: title, page: pageNumber })}
      </canvas>
    </>
  )
}
