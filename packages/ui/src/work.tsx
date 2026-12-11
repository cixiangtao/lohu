import { FilePatch } from './file-changes.js'
import { WorkGoalPanel } from './work-goal.js'
import type { GoalAction } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, FileText } from 'lucide-react'
import {
  splitAttachmentPrompt,
  workBrief,
  type Run,
  type AgentEvent,
  type ToolRequest,
  type WorkDecision,
} from '@lohu/protocol'
import { WorkspaceFileLink, type FileHref } from './workspace-files.js'
import { WorkFlowPanel } from './workflow.js'
import { AttachmentList } from './attachment-preview.js'
import { Markdown } from './markdown.js'
import { Button, Dialog } from './primitives.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/tabs.js'
import { ToolCallDetails } from './trace.js'

/** Starts a Work task from the latest completed Chat turn. */
export function WorkAction({
  busy,
  disabled,
  onStart,
}: {
  busy: boolean
  disabled?: boolean
  onStart: () => void
}) {
  const { t } = useLocale()
  return (
    <Button
      className="ha-work-action"
      variant="outline"
      size="sm"
      disabled={busy || disabled}
      onClick={onStart}
    >
      {busy ? t('handoffPending') : t('handoffToWork')}
      <ArrowRight data-icon="inline-end" aria-hidden="true" />
    </Button>
  )
}

/** Renders the original brief and confirmed deliverables across the task's turns. */
export function WorkTask({
  runs,
  sourceHref,
  onDecision,
  onGoal,
  fileHref,
  onPreview,
}: {
  runs: readonly Run[]
  fileHref?: FileHref
  onPreview?: (path: string) => void
  sourceHref?: string
  onDecision?: (id: string, decision: WorkDecision) => Promise<void>
  onGoal?: (expected: string | null, change: GoalAction) => Promise<void>
}) {
  const { t } = useLocale()
  const first = runs[0]
  if (!first) return null
  const brief = splitAttachmentPrompt(workBrief(first))
  const attachments = [
    ...brief.attachments,
    ...splitAttachmentPrompt(first.prompt).attachments.filter(
      (ref) => !brief.attachments.some(({ id }) => id === ref.id),
    ),
  ]
  return (
    <section className="ha-work-task">
      <header className="ha-work-header">
        {sourceHref && (
          <a href={sourceHref}>
            <ArrowLeft size={15} aria-hidden="true" />
            {t('originalConversation')}
          </a>
        )}
        <h1>{t('workTask')}</h1>
      </header>
      {(brief.text || attachments.length > 0) && (
        <section>
          <h2>{t('taskBrief')}</h2>
          {brief.text && <Markdown>{brief.text}</Markdown>}
          <AttachmentList attachments={attachments} />
        </section>
      )}
      <FileDeliveries runs={runs} fileHref={fileHref} onPreview={onPreview} />
      {onGoal && <WorkGoalPanel runs={runs} update={onGoal} />}
      {onDecision && <WorkFlowPanel runs={runs} reply={onDecision} />}
    </section>
  )
}

type FileRevision = {
  key: string
  round: number
  event: Extract<AgentEvent, { kind: 'result' }>
  call?: ToolRequest
}

/** Lists successful Work writes and opens their immutable snapshots for review. */
export function FileDeliveries({
  runs,
  fileHref,
  onPreview,
}: {
  runs: readonly Run[]
  fileHref?: FileHref
  onPreview?: (path: string) => void
}) {
  const { t } = useLocale()
  const [selection, setSelection] = useState<{ path: string; revision: string }>()
  const files = new Map<string, FileRevision[]>()
  for (const [index, run] of runs.entries()) {
    const calls = new Map<string, ToolRequest>()
    for (const [eventIndex, event] of run.events.entries()) {
      if (event.kind === 'request') for (const call of event.calls) calls.set(call.id, call)
      if (event.kind !== 'result' || event.failed) continue
      for (const change of event.changes ?? [event.change]) {
        const path = change?.path ?? event.artifact
        if (!path) continue
        const revisions = files.get(path) ?? []
        revisions.push({
          key: `${run.id}:${eventIndex}`,
          round: index + 1,
          event: { ...event, change },
          call: calls.get(event.id),
        })
        files.set(path, revisions)
      }
    }
  }
  if (!files.size) return null
  const revisions = selection && files.get(selection.path)
  const current = revisions?.find(({ key }) => key === selection?.revision)
  return (
    <section>
      <h2>{t('deliverables')}</h2>
      <ul className="ha-deliveries">
        {[...files].map(([path, revisions]) => {
          const latest = revisions[revisions.length - 1]!
          const operation = latest.event.change?.operation
          return (
            <li key={path}>
              <Button
                variant="ghost"
                className="ha-delivery"
                aria-haspopup="dialog"
                onClick={() => setSelection({ path, revision: latest.key })}
              >
                <FileText data-icon="inline-start" aria-hidden="true" />
                <code>{path}</code>
                <span>
                  {operation
                    ? t(
                        operation === 'create'
                          ? 'fileCreated'
                          : operation === 'delete'
                            ? 'fileDeleted'
                            : 'fileEdited',
                      )
                    : t('fileRevision', { round: latest.round })}
                </span>
                <ChevronRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </li>
          )
        })}
      </ul>
      <Dialog
        title={selection?.path ?? t('deliverables')}
        className="ha-file-review"
        open={Boolean(current)}
        onOpenChange={(open) => {
          if (!open) setSelection(undefined)
        }}
      >
        {current && revisions && selection && (
          <>
            <fieldset className="ha-file-revisions" aria-label={t('fileRevisionList')}>
              {revisions.map(({ key, round }, index) => (
                <Button
                  key={key}
                  size="sm"
                  variant={key === current.key ? 'secondary' : 'ghost'}
                  aria-pressed={key === current.key}
                  aria-label={t('fileRevisionLabel', { round, revision: index + 1 })}
                  onClick={() => setSelection({ path: selection.path, revision: key })}
                >
                  {t('fileRevision', { round })}
                  {revisions[index - 1]?.round === round || revisions[index + 1]?.round === round
                    ? ` · ${index + 1}`
                    : ''}
                </Button>
              ))}
            </fieldset>
            {fileHref && revisions.at(-1)?.event.change?.operation !== 'delete' && (
              <div className="ha-file-actions">
                {onPreview && (
                  <WorkspaceFileLink
                    path={selection.path}
                    href={fileHref}
                    onPreview={(path) => {
                      setSelection(undefined)
                      onPreview(path)
                    }}
                  >
                    {t('previewCurrentFile')}
                  </WorkspaceFileLink>
                )}
                <a href={fileHref(selection.path)} target="_blank" rel="noopener noreferrer">
                  {t('openOriginal')}
                </a>
                <a href={fileHref(selection.path, true)} download>
                  {t('downloadOriginal')}
                </a>
              </div>
            )}
            <FileRevisionView key={current.key} revision={current} />
          </>
        )}
      </Dialog>
    </section>
  )
}

function FileRevisionView({ revision }: { revision: FileRevision }) {
  const { t } = useLocale()
  const { change, text } = revision.event
  const content = change && (
    <pre className="ha-file-code" aria-label={t('fileContent')}>
      {change.content || t('fileEmpty')}
    </pre>
  )
  return (
    <div className="ha-file-revision">
      {!change ? (
        revision.call?.name === 'present_file' ? null : (
          <p>{t('fileSnapshotMissing')}</p>
        )
      ) : change.operation !== 'create' ? (
        <Tabs defaultValue="changes">
          <TabsList aria-label={t('fileReviewView')} variant="line" activateOnFocus>
            <TabsTrigger value="changes">{t('fileChanges')}</TabsTrigger>
            <TabsTrigger value="content">{t('fileContent')}</TabsTrigger>
          </TabsList>
          <TabsContent value="changes">
            {change.patch ? <FilePatch patch={change.patch} /> : <p>{t('filePatchMissing')}</p>}
          </TabsContent>
          <TabsContent value="content">{content}</TabsContent>
        </Tabs>
      ) : (
        content
      )}
      {revision.call && <ToolCallDetails call={revision.call} result={text} output={revision.event.output} />}
    </div>
  )
}
