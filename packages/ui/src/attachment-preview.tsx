import { createContext, useContext, useEffect, useState } from 'react'
import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType,
  FileVideo,
  MessagesSquare,
  Presentation,
  X,
} from 'lucide-react'
import type { AttachmentPreview, AttachmentReference } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Button, Dialog } from './primitives.js'

type Preview = Exclude<AttachmentPreview, { kind: 'image' }> | { kind: 'image'; url: string }
type LoadPreview = (id: string, signal: AbortSignal) => Promise<Preview>
export const AttachmentPreviewContext = createContext<LoadPreview | undefined>(undefined)

function AttachmentIcon({ name, preview }: { name: string; preview?: Preview }) {
  if (preview?.kind === 'session') return <MessagesSquare />
  const extension = name.split('.').at(-1)?.toLowerCase() ?? ''
  if (/^(png|jpe?g|webp|gif|svg|bmp|tiff?|heic|avif|ico)$/.test(extension)) return <FileImage />
  if (/^(csv|tsv|xlsx?|ods)$/.test(extension)) return <FileSpreadsheet />
  if (/^(zip|gz|tar|rar|7z|bz2|xz)$/.test(extension)) return <FileArchive />
  if (/^(pptx?|odp|key)$/.test(extension)) return <Presentation />
  if (/^(mp3|wav|m4a|flac|ogg|aac)$/.test(extension)) return <FileAudio />
  if (/^(mp4|webm|mov|mkv|avi)$/.test(extension)) return <FileVideo />
  if (/^(html?|css|[cm]?[jt]sx?|py|sh|go|rs|java|json|ya?ml|toml|xml)$/.test(extension)) return <FileCode />
  if (extension === 'pdf') return <FileType />
  if (preview?.kind === 'text' || /^(docx?|odt|rtf|md|txt)$/.test(extension)) return <FileText />
  return <File />
}

export function AttachmentList({
  attachments,
  onRemove,
  disabled,
}: {
  attachments: AttachmentReference[]
  onRemove?: (index: number) => void
  disabled?: boolean
}) {
  const { t } = useLocale()
  if (!attachments.length) return null
  return (
    <ul className="ha-attachments" aria-label={t('attachments')}>
      {attachments.map((attachment, index) => (
        <AttachmentCard
          key={attachment.id + ':' + index}
          attachment={attachment}
          onRemove={onRemove && (() => onRemove(index))}
          disabled={disabled}
        />
      ))}
    </ul>
  )
}

function AttachmentCard({
  attachment: { id, name },
  onRemove,
  disabled,
}: {
  attachment: AttachmentReference
  onRemove?: () => void
  disabled?: boolean
}) {
  const { t } = useLocale()
  const load = useContext(AttachmentPreviewContext)
  const [preview, setPreview] = useState<Preview>()
  const filename = preview?.kind === 'session' ? null : /^(.+)(\.[a-z\d]{1,10})$/i.exec(name)
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPreview(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreview({ kind: 'file' })
      })
    return () => controller.abort()
  }, [load, id])
  return (
    <li className="ha-attachment" data-kind={preview?.kind}>
      {preview?.kind === 'image' ? (
        <Dialog
          title={name}
          className="ha-image-preview"
          trigger={
            <button type="button" className="ha-attachment-thumb" aria-label={t('viewAttachment', { name })}>
              <img src={preview.url} alt="" loading="lazy" onError={() => setPreview({ kind: 'file' })} />
            </button>
          }
        >
          <img src={preview.url} alt={name} />
        </Dialog>
      ) : (
        <span className="ha-attachment-icon" aria-hidden="true">
          <AttachmentIcon name={name} preview={preview} />
        </span>
      )}
      <span className="ha-attachment-copy">
        <span className="ha-attachment-name" title={name}>
          <span>{filename?.[1] ?? name}</span>
          {filename?.[2]}
        </span>
        {(preview?.kind === 'text' || preview?.kind === 'session') && preview.excerpt && (
          <span className="ha-attachment-excerpt">{preview.excerpt}</span>
        )}
      </span>
      {onRemove && (
        <Button
          className="ha-attachment-remove"
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={disabled}
          onClick={onRemove}
          aria-label={t('removeAttachment', { name })}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </li>
  )
}
