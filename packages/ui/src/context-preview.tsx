import { useLocale } from './locale.js'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { CompactRecord, ContextAnalysis, ContextBudget } from '@lohu/protocol'
import { Button, Popover } from './primitives.js'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible.js'
import { TokenCount } from './token-count.js'
import { ContextWindow, type ContextWindowSettings } from './context-window.js'

/** Snapshot shown by the composer while the host analyzes the next request. */
export type ContextPreviewState =
  | { status: 'local' | 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; analysis: ContextAnalysis; refreshing?: boolean }

const categories = [
  ['instructions', 'contextInstructions'],
  ['toolDefinitions', 'contextToolDefinitions'],
  ['history', 'contextHistory'],
  ['toolHistory', 'contextToolHistory'],
  ['draft', 'contextDraft'],
] as const satisfies readonly [keyof ContextAnalysis['tokens'], string][]

const statusKeys = {
  local: 'contextLocal',
  loading: 'contextLoading',
  unavailable: 'contextUnavailable',
  error: 'contextError',
} as const

const lookupLabels = {
  session: 'contextLookupSession',
  source: 'contextLookupSource',
  'session-and-source': 'contextLookupWithSource',
} as const satisfies Record<NonNullable<ContextBudget['historyLookup']>, string>

function historyShortened(budget?: ContextBudget) {
  return Boolean(budget && (budget.summarizedTurns || budget.omittedTurns))
}

/** Describes what the input planner retained or shortened for one request. */
export function ContextBudgetDetails({
  budget,
  request,
  handoff,
}: {
  budget: ContextBudget
  request?: number
  handoff?: boolean
}) {
  const { t } = useLocale()
  const shorterHistory = historyShortened(budget)
  const adjusted = shorterHistory || budget.clippedToolResults > 0
  const toolsOnly = adjusted && !shorterHistory && budget.estimatedInput <= budget.inputLimit
  const lookup =
    budget.historyLookup &&
    (adjusted || budget.historyLookup !== 'session') &&
    lookupLabels[budget.historyLookup]
  if (request === undefined && !adjusted && !budget.retainedTurns && !lookup && !budget.summary?.length)
    return null
  return (
    <div className="ha-context-budget">
      {request !== undefined && (
        <>
          <strong>
            {handoff
              ? t('contextHandoffChange')
              : t(toolsOnly ? 'contextRequestToolExcerpts' : 'contextRequestChange', { request })}
          </strong>
          <p>
            {t('contextRequestBudget')} <TokenCount value={budget.estimatedInput} /> /{' '}
            <TokenCount value={budget.inputLimit} />
          </p>
          {budget.estimatedInput > budget.inputLimit && (
            <p className="ha-failure">{t('contextBudgetExceeded')}</p>
          )}
        </>
      )}
      {adjusted || budget.retainedTurns > 0 ? (
        <ul>
          {(shorterHistory || budget.retainedTurns > 0) && (
            <li>{t('contextTurnsKept', { count: budget.retainedTurns })}</li>
          )}
          {budget.summarizedTurns > 0 && (
            <li>{t('contextTurnsSummarized', { count: budget.summarizedTurns })}</li>
          )}
          {budget.omittedTurns > 0 && <li>{t('contextTurnsOmitted', { count: budget.omittedTurns })}</li>}
          {budget.clippedToolResults > 0 && (
            <li>{t('contextToolResultsClipped', { count: budget.clippedToolResults })}</li>
          )}
        </ul>
      ) : null}
      {lookup && <p>{t(lookup)}</p>}
      {budget.summary && (
        <Collapsible>
          <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
            <ChevronDown data-icon="inline-start" aria-hidden="true" />
            {t('contextViewExcerpt')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ol className="ha-context-excerpts">
              {budget.summary.map(({ user, answer }, index) => (
                <li key={index}>
                  <dl>
                    <dt>{t('contextExcerptUser')}</dt>
                    <dd>{user}</dd>
                    <dt>{t('contextExcerptAnswer')}</dt>
                    <dd>{answer}</dd>
                  </dl>
                </li>
              ))}
            </ol>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}

export function CompactSummary({ record }: { record: CompactRecord }) {
  const { t, formatTokens } = useLocale()
  return (
    <div className="ha-compact-report">
      <strong>
        {t(record.trigger === 'auto' ? 'compactAutomatic' : 'compactManual')} ·{' '}
        {record.fromRound === record.throughRound
          ? t('compactOneRound', { round: record.fromRound })
          : t('compactScope', { from: record.fromRound, through: record.throughRound, count: record.turns })}
      </strong>
      <p>
        {t('compactUsage', {
          before: formatTokens(record.beforeTokens, 'compact'),
          after: formatTokens(record.afterTokens, 'compact'),
          saved: formatTokens(record.beforeTokens - record.afterTokens, 'compact'),
        })}
      </p>
      <p>
        {record.retainedTurns ? t('compactRetained', { count: record.retainedTurns }) : t('compactOriginals')}
      </p>
      {(record.model || record.usage) && (
        <p className="ha-compact-model">
          {record.model}
          {record.model && record.usage && ' · '}
          {record.usage && (
            <>
              {t('compactCost')} <TokenCount value={record.usage.total} />
            </>
          )}
        </p>
      )}
      <Collapsible>
        <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
          <ChevronDown data-icon="inline-start" aria-hidden="true" />
          {t(record.method === 'model' ? 'compactViewSummary' : 'compactViewExcerpt')}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="ha-compact-text">{record.summary}</pre>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

/** Shows a local estimate for the next request and its input breakdown. */
export function ContextPreview({
  windowSettings,
  state,
  onRetry,
  record,
}: {
  windowSettings?: ContextWindowSettings
  state: ContextPreviewState
  onRetry?: () => void
  record?: CompactRecord
}) {
  const { locale, t } = useLocale()
  const formatPercent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const [open, setOpen] = useState(false)
  const analysis = state.status === 'ready' ? state.analysis : undefined
  const refreshing = state.status === 'ready' && state.refreshing
  const budget = analysis?.budget
  const total =
    budget?.estimatedInput ?? Object.values(analysis?.tokens ?? {}).reduce((sum, amount) => sum + amount, 0)
  const limit = budget?.inputLimit
  const ratio = limit ? total / limit : 0
  const percent = ratio > 0 && ratio < 0.001 ? '<' + formatPercent.format(0.001) : formatPercent.format(ratio)
  const usage = t('contextBudgetUsage', { percent })
  const adjusted = historyShortened(budget)
  const description = [refreshing && t('contextLoading'), limit && usage, adjusted && t('contextShortened')]
    .filter(Boolean)
    .join(' · ')
  return (
    <Popover
      label={t('contextAnalysis')}
      className="ha-context-popover"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          className="ha-context-trigger"
          variant="ghost"
          aria-label={t('contextAnalysis')}
          aria-description={description || undefined}
          title={description || t('contextAnalysis')}
        >
          <svg
            viewBox="0 0 20 20"
            className="ha-usage-ring"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="10" cy="10" r="8" opacity=".24" />
            {limit && (
              <circle
                cx="10"
                cy="10"
                r="8"
                pathLength="100"
                strokeDasharray={Math.min(ratio * 100, 100) + ' 100'}
                transform="rotate(-90 10 10)"
              />
            )}
          </svg>
          {!!limit && <span className="ha-usage-label">{t('inputUsageLabel')} </span>}
          <span>{limit ? percent : t('context')}</span>
          {adjusted && <span className="ha-context-shortened">{t('contextShortened')}</span>}
        </Button>
      }
    >
      <div className="ha-context-panel" aria-busy={refreshing || undefined}>
        <h2>{t('contextAnalysis')}</h2>
        {state.status === 'ready' ? (
          <>
            <div className="ha-context-input">
              <dl className="ha-context-limits">
                <div>
                  <dt>{t(refreshing ? 'contextPreviousEstimate' : 'contextEstimate')}</dt>
                  <dd>
                    <TokenCount value={total} />
                  </dd>
                </div>
                <div>
                  <dt>{t('contextInputLimit')}</dt>
                  <dd>{limit ? <TokenCount value={limit} /> : t('contextLimitUnknown')}</dd>
                </div>
              </dl>
              {limit ? (
                <>
                  <meter
                    className="ha-context-meter"
                    min={0}
                    max={limit}
                    value={Math.min(total, limit)}
                    aria-label={t('contextBudgetMeter')}
                    aria-valuetext={usage}
                  />
                  <div className="ha-context-balance">
                    <span>{usage}</span>
                    <span className={total > limit ? 'ha-failure' : undefined}>
                      {t(total > limit ? 'contextOverBy' : 'contextRemaining')}{' '}
                      <TokenCount value={Math.abs(limit - total)} />
                    </span>
                  </div>
                </>
              ) : null}
            </div>
            <section className="ha-context-composition">
              <h3>{t('contextBreakdown')}</h3>
              <dl className="ha-context-breakdown">
                {categories.map(([key, label]) => (
                  <div key={key}>
                    <dt>{t(label)}</dt>
                    <dd>
                      <TokenCount value={state.analysis.tokens[key]} />
                    </dd>
                  </div>
                ))}
              </dl>
              {budget && <ContextBudgetDetails budget={budget} />}
              {budget && (budget.summarizedTurns > 0 || budget.omittedTurns > 0) && (
                <p className="ha-context-note">{t('contextAutoCompactHint')}</p>
              )}
            </section>
            <ContextWindow analysis={state.analysis} settings={windowSettings} />
          </>
        ) : (
          <>
            <output className="ha-context-note">{t(statusKeys[state.status])}</output>
            {state.status === 'error' && onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                {t('contextRetry')}
              </Button>
            )}
          </>
        )}
        {record && <CompactSummary record={record} />}
      </div>
    </Popover>
  )
}
