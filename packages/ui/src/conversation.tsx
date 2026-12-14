import { CompactSummary } from './context-preview.js'
import { RoundChanges } from './file-changes.js'
import { copyFor, useLocale } from './locale.js'
import { useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import { useComposerReferences, type ComposerReferences } from './composer-references.js'
import { MessageQuoteAction, type MessageQuoteActions } from './message-quote-action.js'
import { cn } from 'cn'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  FileText,
  GitFork,
  PanelRightOpen,
  FolderOpen,
  Pencil,
  Maximize2,
  Minimize2,
  Plus,
  CircleCheck,
  Route,
  Search,
  Square,
  Terminal,
} from 'lucide-react'
import {
  attachmentPrompt,
  messageQuoteBlocks,
  splitAttachmentPrompt,
  workArtifacts,
  defaultLocale,
  eventText,
  type Locale,
  type Mode,
  type Profile,
  type Run,
  type SessionSummary,
} from '@lohu/protocol'
import { AttachmentList } from './attachment-preview.js'
import { WorkspaceFileLink } from './workspace-files.js'
import { Markdown } from './markdown.js'
import { InputGroup, InputGroupAddon, InputGroupTextarea } from './components/input-group.js'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible.js'
import { BrandMark, Button } from './primitives.js'
import { ToolApprovalCard } from './tool-approval.js'
import { toolActivity, type ToolStep } from './tool-activity.js'

const defaultCopy = copyFor(defaultLocale)
export const statusText: Record<Run['status'], string> = {
  running: defaultCopy('running'),
  paused: defaultCopy('paused'),
  answer: defaultCopy('answer'),
  error: defaultCopy('error'),
  cancelled: defaultCopy('cancelled'),
}
export const profileText = (value: Profile, locale: Locale = defaultLocale) =>
  copyFor(locale)(value === 'scripted' ? 'localMode' : 'modelMode')

export function ConversationPane({
  children,
  composer,
  queue,
  intro,
  suggestions,
  history,
}: {
  children?: ReactNode
  composer?: ReactNode
  queue?: ReactNode
  intro?: ReactNode
  suggestions?: ReactNode
  history?: ReactNode
}) {
  const { t } = useLocale()
  const content = useRef<HTMLDivElement>(null)
  const [showJump, setShowJump] = useState(false)
  return (
    <div className="ha-conversation" data-empty={intro ? true : undefined}>
      <div
        ref={content}
        className="ha-content"
        hidden={!!intro}
        onScroll={(e) => {
          const pane = e.currentTarget
          setShowJump(pane.scrollHeight - pane.scrollTop - pane.clientHeight > 72)
        }}
      >
        {children}
      </div>
      {!intro && showJump && (
        <div className="ha-jump">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('jumpToLatest')}
            title={t('jumpToLatest')}
            onClick={() => {
              const pane = content.current
              if (pane) pane.scrollTop = pane.scrollHeight
            }}
          >
            <ArrowDown />
          </Button>
        </div>
      )}
      {(intro || queue || composer || suggestions || history) && (
        <div className="ha-compose-region">
          {intro}
          {queue}
          {composer}
          {suggestions}
          {history}
        </div>
      )}
    </div>
  )
}

export function Composer({
  value,
  onChange,
  onSend,
  onCancel,
  running = false,
  disabled = false,
  sendDisabled = false,
  profile,
  model,
  leadingControl,
  workspaceControl,
  permissionsControl,
  contextControl,
  placeholder,
  inputRef,
  onCaret,
  onFollowUp,
  onQueue,
  onCancelEdit,
  editRemovesFollowing,
  onFiles,
  references,
  referenceSource,
  attaching,
}: {
  value: string
  onChange: (text: string) => void
  onSend: (text: string) => void
  onCancel?: () => void
  running?: boolean
  disabled?: boolean
  sendDisabled?: boolean
  profile?: Profile
  model?: string
  leadingControl?: ReactNode
  workspaceControl?: ReactNode
  permissionsControl?: ReactNode
  contextControl?: ReactNode
  placeholder?: string
  inputRef?: import('react').Ref<HTMLTextAreaElement>
  onCaret?: (text: string, position: number) => void
  onFollowUp?: (text: string) => void
  onQueue?: (text: string) => void
  onCancelEdit?: () => void
  editRemovesFollowing?: boolean
  onFiles?: (files: File[]) => void
  references?: ReactNode
  referenceSource?: ComposerReferences
  attaching?: boolean
}) {
  const { locale, t } = useLocale()
  const { text, attachments } = splitAttachmentPrompt(value)
  const editHelp = useId()
  const [expanded, setExpanded] = useState(false)
  const expandLabel = t(expanded ? 'collapseDraft' : 'expandDraft')
  const fileInput = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(inputRef, () => input.current!, [])
  const maxLength = attachments.length ? Math.max(0, 7999 - attachmentPrompt('', attachments).length) : 8000
  const updateText = (next: string) => onChange(attachmentPrompt(next, attachments))
  const mention = useComposerReferences({
    source: referenceSource,
    input,
    text,
    update: updateText,
    maxLength,
    disabled,
  })
  function trackInput(el: HTMLTextAreaElement) {
    if (el.ownerDocument.activeElement !== el) return
    const selection = el.ownerDocument.getSelection()
    if (selection?.rangeCount && !selection.isCollapsed && !el.contains(selection.anchorNode)) return
    onCaret?.(el.value, el.selectionEnd)
    mention.track(el)
  }
  const sendLabel = t(onCancelEdit ? 'sendEditedPrompt' : onQueue ? 'enqueue' : 'sendTask')
  const mode = model || (profile ? profileText(profile, locale) : undefined)
  const send = () => {
    if (!disabled && (!sendDisabled || (running && onFollowUp)) && value.trim()) {
      const dispatch = running ? (onFollowUp ?? onQueue) : (onQueue ?? onSend)
      if (dispatch) {
        setExpanded(false)
        dispatch(value.trim())
      }
    }
  }
  return (
    <form
      className="ha-compose-form"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      {workspaceControl && <div className="ha-composer-workspace">{workspaceControl}</div>}
      {mention.menu}
      {mention.notice}
      <InputGroup className="ha-composer" data-expanded={expanded || undefined}>
        <Button
          type="button"
          className="ha-expand-draft"
          variant="ghost"
          size="icon-sm"
          aria-expanded={expanded}
          title={expandLabel}
          aria-label={expandLabel}
          onClick={() => {
            setExpanded(!expanded)
            input.current?.focus()
          }}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
        {onCancelEdit && (
          <InputGroupAddon align="block-start" className="ha-composer-edit">
            <span id={editHelp}>{t(editRemovesFollowing ? 'editingEarlierPrompt' : 'editingPrompt')}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled && !running}
              onClick={onCancelEdit}
            >
              {t('cancelPromptEdit')}
            </Button>
          </InputGroupAddon>
        )}
        {attachments.length > 0 && (
          <InputGroupAddon align="block-start" className="ha-composer-attachments">
            <AttachmentList
              attachments={attachments}
              disabled={disabled}
              onRemove={(index) =>
                onChange(
                  attachmentPrompt(
                    text,
                    attachments.filter((_, i) => i !== index),
                  ),
                )
              }
            />
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          onDragOver={(e) => {
            if (onFiles && e.dataTransfer.types.includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            if (onFiles && e.dataTransfer.files.length) {
              e.preventDefault()
              if (!disabled) onFiles(Array.from(e.dataTransfer.files))
            }
          }}
          onPaste={(e) => {
            if (onFiles && e.clipboardData.files.length) {
              e.preventDefault()
              if (!disabled) onFiles(Array.from(e.clipboardData.files))
            }
          }}
          ref={input}
          aria-autocomplete={referenceSource ? 'list' : undefined}
          aria-controls={mention.controls}
          aria-activedescendant={mention.selected}
          aria-label={t('taskContent')}
          aria-describedby={onCancelEdit ? editHelp : undefined}
          value={text}
          placeholder={placeholder ?? t('defaultPrompt')}
          maxLength={maxLength}
          onChange={(e) => {
            updateText(e.target.value)
            trackInput(e.currentTarget)
          }}
          onSelect={(e) => trackInput(e.currentTarget)}
          onBlur={mention.dismiss}
          aria-haspopup={referenceSource ? 'grid' : undefined}
          onKeyDown={(e) => {
            if (mention.onKeyDown(e)) return
            if (expanded && e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              setExpanded(false)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              send()
            }
          }}
        />
        {running && value.trim() && (onQueue || onFollowUp) && (
          <InputGroupAddon align="block-end" className="ha-composer-dispatch">
            {onFollowUp && (
              <Button type="submit" size="sm" disabled={disabled}>
                {t('sendFollowUp')}
              </Button>
            )}
            {onQueue && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || sendDisabled}
                onClick={() => onQueue(value.trim())}
              >
                {t('enqueue')}
              </Button>
            )}
          </InputGroupAddon>
        )}
        <InputGroupAddon align="block-end" className="ha-composer-toolbar">
          <div className="ha-composer-tools">
            {onFiles && (
              <>
                <input
                  type="file"
                  multiple
                  hidden
                  ref={fileInput}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    if (files.length) onFiles(files)
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="ha-attach"
                  title={t('attachFiles')}
                  aria-label={t('attachFiles')}
                  disabled={disabled}
                  onClick={() => fileInput.current?.click()}
                >
                  <Plus aria-hidden="true" />
                </Button>
              </>
            )}
            {attaching && <output>{t('uploading')}</output>}
            {references}
            {mention.trigger}
          </div>
          {leadingControl ??
            (mode && (
              <span className="ha-mode" title={mode}>
                <Terminal size={15} />
                <span>{mode}</span>
              </span>
            ))}
          <div className="ha-composer-actions">
            {permissionsControl}
            {contextControl}
            {running ? (
              <Button
                className="ha-send"
                size="icon"
                type="button"
                aria-label={t('stopRun')}
                title={t('stopRun')}
                onClick={onCancel}
              >
                <Square fill="currentColor" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                className="ha-send"
                size="icon"
                aria-label={sendLabel}
                title={sendLabel}
                type="submit"
                disabled={disabled || sendDisabled || !value.trim()}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            )}
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}

function pendingApproval(run: Run | undefined) {
  if (run?.status !== 'running') return
  const lastResume = run.events.findLastIndex((event) => event.kind === 'resumed')
  const request = run.events.findLast((event, index) => index > lastResume && event.kind === 'approval')
  if (
    request?.kind === 'approval' &&
    !run.events.some(
      (event) => event.kind === 'approval-decision' && event.approvalId === request.approval.id,
    )
  )
    return request.approval
}

type ModelText = { index: number; channel: 'reasoning' | 'commentary'; text: string }

function modelOutput(run: Run) {
  const { batches, pending } = toolActivity(run)
  const activity: (ModelText | { index: number; channel: 'tools'; steps: ToolStep[] })[] = []
  let open: ModelText | undefined
  let draft = ''
  let hasCommentary = false
  for (const [index, event] of run.events.entries()) {
    if (event.kind === 'step' || event.kind === 'resumed') {
      draft = ''
      open = undefined
      hasCommentary = false
    } else if (event.kind === 'model-output') {
      if (event.channel === 'answer') {
        draft += event.text
        open = undefined
      } else {
        if (event.channel === 'commentary') hasCommentary = true
        if (open?.channel === event.channel) open.text += event.text
        else {
          open = { index, channel: event.channel, text: event.text }
          activity.push(open)
        }
      }
    } else if (event.kind === 'request') {
      // Chat Completions only distinguishes a tool-call message at the end of the request.
      const text = event.text || draft
      if (!hasCommentary && text.trim()) activity.push({ index, channel: 'commentary', text })
      const steps = batches.get(index)
      if (steps?.length) {
        const previous = activity.at(-1)
        if (previous?.channel === 'tools') previous.steps.push(...steps)
        else activity.push({ index, channel: 'tools', steps })
      }
      draft = ''
      open = undefined
    }
  }
  return {
    activity: activity.filter((part) => part.channel === 'tools' || part.text.trim()),
    draft,
    activeActivity: open?.index,
    pending,
  }
}

function CopyMessage({ text, label }: { text: string; label: string }) {
  const { t } = useLocale()
  const [feedback, setFeedback] = useState<'messageCopied' | 'messageCopyFailed'>()
  useEffect(() => {
    if (!feedback) return
    const timeout = setTimeout(() => setFeedback(undefined), feedback === 'messageCopied' ? 2000 : 5000)
    return () => clearTimeout(timeout)
  }, [feedback])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback('messageCopied')
    } catch {
      setFeedback('messageCopyFailed')
    }
  }
  const Icon = feedback === 'messageCopied' ? Check : Copy
  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        title={feedback === 'messageCopied' ? t(feedback) : label}
        onClick={() => void copy()}
      >
        <Icon aria-hidden="true" />
      </Button>
      <output className={feedback === 'messageCopyFailed' ? undefined : 'sr-only'}>
        {feedback && t(feedback)}
      </output>
    </>
  )
}

function UserPrompt({ prompt }: { prompt: string }) {
  const { text, attachments } = splitAttachmentPrompt(prompt)
  return (
    <>
      {text &&
        messageQuoteBlocks(text).map((block, i) =>
          block.quoted ? <blockquote key={i}>{block.text}</blockquote> : <p key={i}>{block.text}</p>,
        )}
      <AttachmentList attachments={attachments} />
    </>
  )
}

function ToolProgress({ steps }: { steps: ToolStep[] }) {
  const { t } = useLocale()
  const visible = steps.filter((step) => step.status !== 'toolQueued')
  const queued = steps.length - visible.length
  const earlier = Math.max(0, visible.length - 3)
  function row({ call, status }: ToolStep, index: number) {
    const Icon = status === 'toolComplete' ? CircleCheck : Terminal
    return (
      <div key={index} className="ha-tool-progress-row" data-status={status}>
        {status === 'running' ? <BrandMark size={20} /> : <Icon size={15} aria-hidden="true" />}
        <code>{call.name}</code>
        <span>{t(status)}</span>
      </div>
    )
  }
  return (
    <div className="ha-tool-progress">
      {earlier > 0 && (
        <details>
          <summary>{t('earlierTools', { count: earlier })}</summary>
          {visible.slice(0, earlier).map(row)}
        </details>
      )}
      <div aria-live="polite">
        {visible.slice(earlier).map(row)}
        {queued > 0 && <small>{t('queuedTools', { count: queued })}</small>}
      </div>
    </div>
  )
}

function RunProgress({ run }: { run: Run }) {
  const { locale, t } = useLocale()
  const step = run.events.findLast(({ kind }) => kind === 'step' || kind === 'resumed')
  const detail = step && eventText(step, locale)
  if (run.profile === 'scripted') {
    return <output className="ha-answer block">{detail || t('processing')}</output>
  }

  return (
    <output className="ha-thinking">
      <BrandMark size={44} />
      <span className="ha-thinking-copy">
        <strong>{t('thinking')}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </output>
  )
}

/** Branch controls stay with the answer that supplied the context. */
export function ChatBranchActions({
  run,
  side,
  items,
  create,
  open,
}: {
  run: Run
  side: boolean
  items: SessionSummary[]
  create: (kind: 'branch' | 'side') => void
  open: (item: SessionSummary) => void
}) {
  const { t } = useLocale()
  return (
    <>
      {run.status !== 'running' && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('forkChat')}
          title={t('forkChat')}
          onClick={() => create('branch')}
        >
          <GitFork />
        </Button>
      )}
      {side && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('startSideChat')}
          title={t('startSideChat')}
          onClick={() => create('side')}
        >
          <PanelRightOpen />
        </Button>
      )}
      {items.map((item) => (
        <Button key={item.id} size="sm" variant="ghost" onClick={() => open(item)}>
          {t(item.branch?.kind === 'side' ? 'sideChat' : 'branchChat')} · {item.title}
        </Button>
      ))}
    </>
  )
}

export function MessageList({
  initialRun,
  fileHref,
  onPreview,
  runs,
  selected,
  onInspect,
  finalAction,
  afterLast,
  work = false,
  onApproval,
  onEditPrompt,
  turnActions,
  quotes,
  editDisabled,
}: {
  initialRun?: string
  runs: Run[]
  selected?: string
  onInspect: (id: string) => void
  fileHref?: (path: string) => string
  onPreview?: (path: string) => void
  finalAction?: ReactNode
  afterLast?: ReactNode
  work?: boolean
  onApproval?: (id: string, allow: boolean, always?: boolean) => Promise<void>
  onEditPrompt?: (run: Run) => void
  turnActions?: (run: Run) => ReactNode
  quotes?: MessageQuoteActions
  editDisabled?: boolean
}) {
  const { locale, t } = useLocale()
  const bottom = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const last = runs.at(-1)
  const approval = pendingApproval(last)
  const followLatest = !work || runs.length > 1
  useEffect(() => {
    const pane = bottom.current?.closest('.ha-content')
    if (!pane) return
    const trackScroll = () => {
      nearBottom.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 64
    }
    trackScroll()
    pane.addEventListener('scroll', trackScroll, { passive: true })
    return () => pane.removeEventListener('scroll', trackScroll)
  }, [])
  useEffect(() => {
    if (followLatest || approval?.id) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [last?.id, followLatest, approval?.id])
  useEffect(() => {
    if (nearBottom.current) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [last?.events.length])
  useEffect(() => {
    if (!initialRun) return
    const article = document.getElementById('run-' + initialRun)
    if (article) {
      nearBottom.current = false
      article.scrollIntoView({ block: 'start' })
    }
  }, [initialRun])
  return (
    <div className="ha-messages" ref={area}>
      {runs.map((run, index) => {
        const end = run.events.findLast(
          (event) =>
            event.kind !== 'work-permissions' &&
            event.kind !== 'workflow' &&
            event.kind !== 'work-goal' &&
            event.kind !== 'workspace-changes' &&
            event.kind !== 'manual-compact',
        )
        const compact = run.events.findLast((e) => e.kind === 'manual-compact')
        const review = run.events.findLast((event) => event.kind === 'workspace-changes')
        const reply = end ? eventText(end, locale) : t('processing')
        const { activity, draft, activeActivity, pending } = modelOutput(run)
        const usageWithoutSummary =
          run.status === 'answer' &&
          !activity.some(({ channel }) => channel === 'reasoning') &&
          run.events.some(
            (event) =>
              event.kind === 'usage' && event.phase === 'run' && (event.usage.reasoningOutput ?? 0) > 0,
          )
        const streaming = run.status === 'running'
        const copyableAnswer = run.status === 'answer' ? reply : !streaming ? draft : ''
        const calls = run.events.flatMap((event) => (event.kind === 'request' ? event.calls : []))
        const tools = [...new Set(calls.map((call) => call.name))].join(' · ')
        const presented = fileHref && workArtifacts([run])
        const traceLabel = !calls.length
          ? t('trace')
          : calls.length === 1
            ? t('runOneToolCall')
            : t('runToolCalls', { count: calls.length })
        const status = t(run.status)
        return (
          <article key={run.id} id={'run-' + run.id}>
            {(!work || index > 0) && (
              <div className="ha-question-group">
                <div className="ha-question">
                  <UserPrompt prompt={run.prompt} />
                </div>
                <div className="ha-message-actions ha-question-actions">
                  <CopyMessage text={run.prompt} label={t('copyPrompt')} />
                  {onEditPrompt && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('editPrompt')}
                      title={t('editPrompt')}
                      disabled={editDisabled || streaming}
                      onClick={() => onEditPrompt(run)}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>
            )}
            {run.events
              .filter((event) => event.kind === 'follow-up')
              .map((event) => (
                <div key={event.messageId} className="ha-question">
                  <UserPrompt prompt={event.text} />
                </div>
              ))}
            <div className="ha-response">
              <div className="ha-response-meta">
                <BrandMark size={25} />
                <b>Lohu</b>
                <Button
                  className="ha-inspect"
                  variant="ghost"
                  aria-label={t(calls.length ? 'viewToolCalls' : 'viewTrace', { trace: traceLabel })}
                  aria-description={tools ? t('runStatusWithTools', { status, tools }) : status}
                  aria-expanded={selected === run.id}
                  onClick={() => onInspect(run.id)}
                >
                  {run.status === 'answer' ? (
                    <CircleCheck className="ha-complete" aria-hidden="true" />
                  ) : (
                    <Route aria-hidden="true" />
                  )}
                  <span className="ha-inspect-summary">
                    <strong>{traceLabel}</strong>
                    {tools && <small title={tools}>{tools}</small>}
                  </span>
                  <span className="ha-run-state" data-status={run.status}>
                    <i className="ha-dot" aria-hidden="true" />
                    {status}
                  </span>
                  <ChevronRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
              {activity.map((part) => {
                if (part.channel === 'tools')
                  return <ToolProgress key={'tools-' + part.index} steps={part.steps} />
                const { index, channel, text } = part
                const active = streaming && index === activeActivity
                return channel === 'reasoning' ? (
                  <Collapsible key={index} className="ha-model-reasoning" defaultOpen>
                    <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
                      <ChevronRight data-icon="inline-start" aria-hidden="true" />
                      {t('reasoningSummary')}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <Markdown streaming={active}>{text}</Markdown>
                    </CollapsibleContent>
                  </Collapsible>
                ) : (
                  <Markdown key={index} streaming={active} className="ha-model-commentary">
                    {text}
                  </Markdown>
                )
              })}
              {usageWithoutSummary && <p className="ha-model-reasoning">{t('reasoningUsageOnly')}</p>}
              {run.status !== 'answer' && draft.trim() && (
                <Markdown streaming={streaming} className="ha-answer ha-quotable">
                  {draft}
                </Markdown>
              )}
              {run.id === last?.id && approval && onApproval ? (
                <ToolApprovalCard
                  key={approval.id}
                  approval={approval}
                  call={calls.findLast(({ id }) => id === approval.callId)}
                  decide={(allow, always) => onApproval(approval.id, allow, always)}
                />
              ) : run.status === 'answer' ? (
                <Markdown className="ha-answer ha-quotable">{reply}</Markdown>
              ) : streaming ? (
                !pending && !draft.trim() && <RunProgress run={run} />
              ) : (
                <p className={cn('ha-answer', run.status === 'error' && 'ha-failure')}>{reply}</p>
              )}
              {fileHref &&
                presented?.map((path) => (
                  <div className="ha-file-actions" key={path}>
                    <WorkspaceFileLink path={path} href={fileHref} onPreview={onPreview}>
                      {t(onPreview ? 'filePreview' : 'openOriginal')} · {path}
                    </WorkspaceFileLink>
                  </div>
                ))}
              {(copyableAnswer.trim() || turnActions || (run.id === last?.id && finalAction)) && (
                <div className="ha-message-actions">
                  {copyableAnswer.trim() && <CopyMessage text={copyableAnswer} label={t('copyReply')} />}
                  {turnActions?.(run)}
                  {run.id === last?.id && finalAction}
                </div>
              )}
              {compact && <CompactSummary record={compact.record} />}
              {review && <RoundChanges review={review} />}
              {run.id === last?.id && afterLast}
            </div>
          </article>
        )
      })}
      <div ref={bottom} />
      {quotes && <MessageQuoteAction area={area} {...quotes} />}
    </div>
  )
}

export function ConversationStart({
  workspace,
  workspacePicker,
  mode = 'chat',
}: {
  workspace?: string
  workspacePicker?: ReactNode
  mode?: Mode
}) {
  const { t } = useLocale()
  return (
    <div className="ha-welcome">
      <h1>
        <BrandMark size={34} />
        {mode === 'work' ? t('newWork') : t('startChat')}
      </h1>
      {workspacePicker ??
        (mode === 'work' ? (
          <p>{workspace ? t('workDeliverTo', { workspace }) : t('workDeliverToWorkspace')}</p>
        ) : (
          workspace && <p>{t('askInWorkspace', { workspace })}</p>
        ))}
    </div>
  )
}

const examples = [
  { icon: FileText, title: 'exampleStartup', prompt: 'exampleStartupPrompt' },
  { icon: FolderOpen, title: 'exampleFiles', prompt: 'exampleFilesPrompt' },
  { icon: Search, title: 'exampleSearch', prompt: 'exampleSearchPrompt' },
] as const
export function PromptSuggestions({
  disabled,
  emptyWorkspace,
  onSend,
}: {
  disabled?: boolean
  emptyWorkspace?: boolean
  onSend: (prompt: string) => void
}) {
  const { t } = useLocale()
  const prompts = emptyWorkspace ? examples.filter(({ prompt }) => prompt === 'exampleFilesPrompt') : examples
  return (
    <fieldset className="ha-examples">
      <legend>{t('examples')}</legend>
      <div className="ha-example-list">
        {prompts.map(({ icon: Icon, title, prompt }) => (
          <Button variant="outline" disabled={disabled} key={title} onClick={() => onSend(t(prompt))}>
            <Icon data-icon="inline-start" aria-hidden="true" />
            <span>{t(title)}</span>
          </Button>
        ))}
      </div>
    </fieldset>
  )
}
