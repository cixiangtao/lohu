import { useState } from 'react'
import { Pencil, X } from 'lucide-react'
import {
  attachmentPrompt,
  messageText,
  splitAttachmentPrompt,
  type QueuedPrompt,
  type QueueAction,
} from '@lohu/protocol'
import { AttachmentList } from './attachment-preview.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'
import { Button, Textarea } from './primitives.js'

type Change = (id: string, revision: number, action: QueueAction) => Promise<void>

function focusEditor(input: HTMLTextAreaElement | null) {
  input?.focus()
}

function QueueRow({ item, run, change }: { item: QueuedPrompt; run?: string; change: Change }) {
  const { t, locale, errorText } = useLocale()
  const [edit, setEdit] = useState<{ prompt: string; revision: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const { text, attachments } = splitAttachmentPrompt(edit?.prompt ?? item.prompt)
  async function act(action: QueueAction) {
    setBusy(true)
    setError(undefined)
    try {
      await change(item.id, edit?.revision ?? item.revision, action)
      setEdit(undefined)
    } catch (reason) {
      setError(reason)
    } finally {
      setBusy(false)
    }
  }
  return (
    <li>
      {edit ? (
        <>
          <Textarea
            ref={focusEditor}
            aria-label={t('queueEdit')}
            value={text}
            maxLength={
              attachments.length ? Math.max(0, 7999 - attachmentPrompt('', attachments).length) : 8000
            }
            onChange={(e) => setEdit({ ...edit, prompt: attachmentPrompt(e.target.value, attachments) })}
          />
          <AttachmentList
            attachments={attachments}
            disabled={busy}
            onRemove={(index) =>
              setEdit({
                ...edit,
                prompt: attachmentPrompt(
                  text,
                  attachments.filter((_, i) => i !== index),
                ),
              })
            }
          />
          <div className="ha-queue-actions">
            <Button
              size="sm"
              type="button"
              disabled={busy || !edit.prompt.trim()}
              onClick={() => void act({ action: 'edit', prompt: edit.prompt })}
            >
              {t('queueSave')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setEdit(undefined)
                setError(undefined)
              }}
            >
              {t('cancelPromptEdit')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="ha-queue-row">
            <span title={text || attachments.map((a) => a.name).join(', ')}>
              {[text, ...attachments.map((a) => a.name)].filter(Boolean).join(' · ')}
            </span>
            {run && (
              <Button
                size="sm"
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => void act({ action: 'steer', runId: run })}
              >
                {t('queueSteer')}
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              type="button"
              title={t('queueEdit')}
              aria-label={t('queueEdit')}
              disabled={busy}
              onClick={() => setEdit({ prompt: item.prompt, revision: item.revision })}
            >
              <Pencil />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              type="button"
              title={t('queueRemove')}
              aria-label={t('queueRemove')}
              disabled={busy}
              onClick={() => void act({ action: 'remove' })}
            >
              <X />
            </Button>
          </div>
          {item.problem && (
            <div className="ha-queue-actions">
              <span>{messageText(item.problem, locale)}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ action: 'retry' })}
              >
                {t('queueRetry')}
              </Button>
            </div>
          )}
        </>
      )}
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
    </li>
  )
}

export function MessageQueue({
  items,
  run,
  change,
}: {
  items: QueuedPrompt[]
  run?: string
  change: Change
}) {
  const { t } = useLocale()
  return (
    <section className="ha-turn-queue" aria-label={t('queueTitle')}>
      <h3>{t('queueCount', { count: items.length })}</h3>
      <ol>
        {items.map((item) => (
          <QueueRow key={item.id} item={item} run={run} change={change} />
        ))}
      </ol>
    </section>
  )
}
