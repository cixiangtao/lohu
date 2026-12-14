import { RoundChanges } from './file-changes.js'
import { useLocale, workAccessLabels } from './locale.js'
import type { ReactNode } from 'react'
import { cn } from 'cn'
import { ChevronDown, Check, Code2, ListTree, Terminal, CircleAlert } from 'lucide-react'
import {
  eventText,
  toolDescription,
  type ModelUsage,
  type Run,
  type ToolRequest,
  type ToolOutputReference,
  type ToolSummary,
} from '@lohu/protocol'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/tabs.js'
import { CompactSummary, ContextBudgetDetails } from './context-preview.js'
import { TokenCount } from './token-count.js'
import { toolActivity, type ToolStep } from './tool-activity.js'

export function ToolCallDetails({
  call,
  result,
  failed = false,
  status,
  output,
}: {
  call: ToolRequest
  result?: string
  failed?: boolean
  status?: ToolStep['status']
  output?: ToolOutputReference
}) {
  const { t } = useLocale()
  const original =
    output &&
    !output.inline &&
    '/api/sessions/' + output.sessionId + '/runs/' + output.runId + '/outputs/' + output.id
  let args = call.args
  let subject: string | undefined
  try {
    const value: unknown = JSON.parse(args)
    args = JSON.stringify(value, null, 2)
    if (value && typeof value === 'object') {
      if (call.name === 'read_skill' && 'name' in value && typeof value.name === 'string')
        subject = value.name
      if (
        (call.name === 'mcp_call_tool' || call.name === 'mcp_search_tools') &&
        'server' in value &&
        typeof value.server === 'string'
      ) {
        subject =
          'tool' in value && typeof value.tool === 'string' ? value.server + ' / ' + value.tool : value.server
      }
    }
  } catch {
    /* Preserve malformed model output for inspection. */
  }
  return (
    <Collapsible className="ha-tool">
      <CollapsibleTrigger className="ha-tool-trigger">
        <Terminal size={14} />
        <code title={subject ?? call.name}>
          {call.name}
          {subject && <small className="ha-tool-subject"> · {subject}</small>}
        </code>
        <span className={cn(failed && 'ha-failure')}>
          {t(status ?? (failed ? 'error' : result === undefined ? 'running' : 'toolComplete'))}
        </span>
        <ChevronDown size={14} />
      </CollapsibleTrigger>
      <CollapsibleContent className="ha-tool-body">
        <b>{t('toolArguments')}</b>
        <pre>{args}</pre>
        <b>{t('toolResult')}</b>
        <pre>{result ?? t(status && status !== 'running' ? status : 'waitingForTool')}</pre>
        {output && original && (
          <div className="ha-file-actions">
            <a href={original} target="_blank" rel="noopener noreferrer">
              {t('toolOriginal')}
            </a>
            {output.images.map((_, i) => (
              <a key={i} href={original + '?image=' + (i + 1)} target="_blank" rel="noopener noreferrer">
                {t('toolOriginalImage', { index: i + 1 })}
              </a>
            ))}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
/** Displays actual provider counts for a request or an aggregate of reported requests. */
export function TokenUsage({ usage }: { usage: ModelUsage }) {
  const { t } = useLocale()
  const counts = [
    ['tokenInput', usage.input],
    ['tokenOutput', usage.output],
    ['tokenCached', usage.cachedInput],
    ['tokenReasoning', usage.reasoningOutput],
  ] as const
  return (
    <dl className="ha-usage-counts">
      {counts.map(
        ([label, value]) =>
          value !== undefined && (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>
                <TokenCount value={value} />
              </dd>
            </div>
          ),
      )}
    </dl>
  )
}

export function RunTimeline({ run }: { run?: Run }) {
  const { locale, t } = useLocale()
  if (!run)
    return (
      <div className="ha-trace-empty">
        <ListTree size={28} />
        <h3>{t('waitingForRun')}</h3>
        <p>{t('traceEmpty')}</p>
      </div>
    )
  const { batches } = toolActivity(run)
  const steps = run.events.filter((event) => event.kind === 'step').length
  let total: number | undefined
  for (const event of run.events) {
    const usage =
      event.kind === 'usage' ? event.usage : event.kind === 'manual-compact' ? event.record.usage : undefined
    if (usage) total = (total ?? 0) + usage.total
  }
  return (
    <div className="ha-timeline">
      <div className="ha-trace-status" data-status={run.status}>
        <i className="ha-dot" />
        {t(run.status)}
        <span>{steps === 1 ? t('traceOneStep') : t('traceSteps', { count: steps })}</span>
      </div>
      {total !== undefined && (
        <div className="ha-usage-total" aria-label={t('tokenUsage')}>
          <span>{t('tokenUsageTotal')}</span>
          <strong>
            <TokenCount value={total} />
          </strong>
        </div>
      )}
      <ol>
        {run.events.map((e, i) => {
          if (
            e.kind === 'result' ||
            e.kind === 'model-output' ||
            e.kind === 'brief' ||
            e.kind === 'work-start' ||
            e.kind === 'workflow' ||
            e.kind === 'work-goal' ||
            e.kind === 'tool-started'
          )
            return null
          if (e.kind === 'manual-compact')
            return (
              <li key={i}>
                <CompactSummary record={e.record} />
                {e.record.usage && <TokenUsage usage={e.record.usage} />}
              </li>
            )
          if (e.kind === 'workspace-changes')
            return (
              <li key={i}>
                <RoundChanges review={e} />
              </li>
            )
          if (e.kind === 'context')
            return (
              <li className="ha-context-step" key={i}>
                <ContextBudgetDetails budget={e.budget} request={e.request} handoff={e.phase === 'handoff'} />
              </li>
            )
          if (e.kind === 'work-permissions')
            return (
              <li className="ha-step" key={i}>
                {t('taskPermissions')} · {t(workAccessLabels[e.permissions.access])}
                {' · '}
                {t(`sandbox.${e.permissions.sandbox ?? 'workspace'}`)}
                {e.permissions.writableDirectories.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </li>
            )
          if (e.kind === 'work-summary')
            return (
              <li key={i}>
                <Collapsible className="ha-tool">
                  <CollapsibleTrigger className="ha-tool-trigger">
                    <ListTree size={14} aria-hidden="true" />
                    {eventText(e, locale)}
                    <ChevronDown size={14} aria-hidden="true" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="ha-tool-body">
                    <pre>{e.summary}</pre>
                  </CollapsibleContent>
                </Collapsible>
              </li>
            )
          if (e.kind === 'usage')
            return (
              <li key={i} className="ha-usage-request">
                <div className="ha-usage-total">
                  <span>
                    {e.phase === 'handoff'
                      ? t('usageHandoff')
                      : e.phase === 'summary'
                        ? t('usageWorkSummary')
                        : t('usageRequest', { request: e.request })}
                  </span>
                  <strong>
                    <TokenCount value={e.usage.total} />
                  </strong>
                </div>
                <TokenUsage usage={e.usage} />
              </li>
            )
          if (e.kind === 'request')
            return batches.get(i)?.map(({ call, status, result }, index) => (
              <li key={i + '-' + index}>
                <ToolCallDetails
                  call={call}
                  status={status}
                  result={result && eventText(result, locale)}
                  output={result?.output}
                  failed={result?.failed}
                />
              </li>
            ))
          return (
            <li key={i} className="ha-step">
              {e.kind === 'answer' ? (
                <>
                  <Check size={14} />
                  {t('finalAnswer')}
                </>
              ) : e.kind === 'error' ? (
                <>
                  <CircleAlert size={14} />
                  {eventText(e, locale)}
                </>
              ) : (
                eventText(e, locale)
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
export type InspectorView = 'trace' | 'tools' | 'files'

export function Inspector({
  run,
  permissionsControl,
  tools,
  toolsStatus,
  files,
  view,
  onViewChange,
}: {
  run?: Run
  permissionsControl?: ReactNode
  tools: readonly ToolSummary[]
  files?: ReactNode
  toolsStatus?: string
  view?: InspectorView
  onViewChange?: (view: InspectorView) => void
}) {
  const { locale, t } = useLocale()
  return (
    <Tabs
      className="ha-inspector"
      defaultValue="trace"
      value={view}
      onValueChange={(nextView) => {
        if (nextView === 'trace' || nextView === 'tools' || nextView === 'files') onViewChange?.(nextView)
      }}
    >
      <TabsList className="ha-tabs" aria-label={t('detailsView')} activateOnFocus>
        <TabsTrigger value="trace">{t('trace')}</TabsTrigger>
        <TabsTrigger value="tools">{t('availableTools')}</TabsTrigger>
        {files && <TabsTrigger value="files">{t('workspaceFiles')}</TabsTrigger>}
      </TabsList>
      {permissionsControl}
      <TabsContent value="trace">
        <RunTimeline key={run?.id} run={run} />
      </TabsContent>
      {files && <TabsContent value="files">{files}</TabsContent>}
      <TabsContent value="tools">
        {toolsStatus ? (
          <div className="ha-trace-empty">
            <output>{toolsStatus}</output>
          </div>
        ) : (
          <ul aria-label={t('availableTools')} className="ha-tools">
            {tools.map((tool) => (
              <li key={tool.name}>
                <div>
                  <Code2 size={15} />
                  <code>{tool.name}</code>
                </div>
                <p>{toolDescription(tool, locale)}</p>
              </li>
            ))}
          </ul>
        )}
      </TabsContent>
    </Tabs>
  )
}
