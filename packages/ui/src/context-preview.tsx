import { useLocale } from './locale.js'
import { useState } from 'react'
import { ChartNoAxesColumnIncreasing, ChevronDown } from 'lucide-react'
import type { ContextAnalysis, ContextBudget } from '@lohu/protocol'
import { Button, Popover } from './primitives.js'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible.js'
import { TokenCount } from './token-count.js'

/** Snapshot shown by the composer while the host analyzes the next request. */
export type ContextPreviewState =
  | { status: 'local' | 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; analysis: ContextAnalysis }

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

function shortened(budget?: ContextBudget) {
  return Boolean(budget && (budget.summarizedTurns || budget.omittedTurns || budget.clippedToolResults))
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
  const adjusted = shortened(budget)
  return (
    <div className="ha-context-budget">
      {request !== undefined && (
        <strong>{handoff ? t('contextHandoffChange') : t('contextRequestChange', { request })}</strong>
      )}
      <p>
        {t(request === undefined ? 'contextInputBudget' : 'contextRequestBudget')}{' '}
        {request !== undefined && (
          <>
            <TokenCount value={budget.estimatedInput} /> /{' '}
          </>
        )}
        <TokenCount value={budget.inputLimit} />
      </p>
      {budget.estimatedInput > budget.inputLimit && (
        <p className="ha-failure">{t('contextBudgetExceeded')}</p>
      )}
      {adjusted || budget.retainedTurns > 0 ? (
        <ul>
          <li>{t('contextTurnsKept', { count: budget.retainedTurns })}</li>
          {budget.summarizedTurns > 0 && (
            <li>{t('contextTurnsSummarized', { count: budget.summarizedTurns })}</li>
          )}
          {budget.omittedTurns > 0 && <li>{t('contextTurnsOmitted', { count: budget.omittedTurns })}</li>}
          {budget.clippedToolResults > 0 && (
            <li>{t('contextToolResultsClipped', { count: budget.clippedToolResults })}</li>
          )}
        </ul>
      ) : null}
      {budget.historyLookup && (adjusted || budget.historyLookup !== 'session') && (
        <p>{t(lookupLabels[budget.historyLookup])}</p>
      )}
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

/** Shows a local estimate for the next request and its input breakdown. */
export function ContextPreview({ state, onRetry }: { state: ContextPreviewState; onRetry?: () => void }) {
  const { locale, t } = useLocale()
  const formatPercent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const [open, setOpen] = useState(false)
  const analysis = state.status === 'ready' ? state.analysis : undefined
  const budget = analysis?.budget
  const total =
    budget?.estimatedInput ?? Object.values(analysis?.tokens ?? {}).reduce((sum, amount) => sum + amount, 0)
  const capacity = budget?.inputLimit ?? analysis?.contextWindow
  const ratio = capacity ? total / capacity : 0
  const percent = ratio > 0 && ratio < 0.001 ? '<' + formatPercent.format(0.001) : formatPercent.format(ratio)
  const usage = budget ? t('contextBudgetUsage', { percent }) : percent
  const adjusted = shortened(budget)
  return (
    <Popover
      label={t('contextAnalysis')}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          className="ha-context-trigger"
          variant="ghost"
          aria-label={t('contextAnalysis')}
          aria-description={
            capacity ? [usage, adjusted && t('contextShortened')].filter(Boolean).join(' · ') : undefined
          }
          title={capacity ? usage : t('contextAnalysis')}
        >
          <ChartNoAxesColumnIncreasing data-icon="inline-start" aria-hidden="true" />
          <span>{capacity ? percent : t('context')}</span>
          {adjusted && <span className="ha-context-shortened">{t('contextShortened')}</span>}
        </Button>
      }
    >
      <div className="ha-context-panel">
        <h2>{t('contextAnalysis')}</h2>
        {state.status === 'ready' ? (
          <>
            <div className="ha-context-total">
              <span>
                <strong>
                  <TokenCount value={total} />
                </strong>{' '}
                {t('contextEstimate')}
              </span>
              {capacity ? <span>{usage}</span> : null}
            </div>
            {capacity ? (
              <meter
                className="ha-context-meter"
                min={0}
                max={capacity}
                value={Math.min(total, capacity)}
                aria-label={t(budget ? 'contextBudgetMeter' : 'contextUsage')}
                aria-valuetext={usage}
              />
            ) : null}
            {analysis?.contextWindow ? (
              <p className="ha-context-note">
                {t('contextWindow')} <TokenCount value={analysis.contextWindow} />
              </p>
            ) : (
              <p className="ha-context-note">{t('contextWindowUnknown')}</p>
            )}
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
            <p className="ha-context-note">{t('contextDisclaimer')}</p>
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
      </div>
    </Popover>
  )
}
