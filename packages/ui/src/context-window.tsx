import { useEffect, useId, useRef, useState } from 'react'
import {
  isContextWindow,
  maximumContextWindow,
  minimumContextWindow,
  type ContextAnalysis,
  type ContextWindowPolicy,
  type ModelSettingsUpdate,
} from '@lohu/protocol'
import { useLocale } from './locale.js'
import { OptionSelect } from './option-select.js'
import { Button, Input } from './primitives.js'
import { TokenCount } from './token-count.js'

export interface ContextWindowSettings {
  model: string
  pending?: boolean
  save: (
    preference: NonNullable<ModelSettingsUpdate['contextPreference']>,
    signal: AbortSignal,
  ) => Promise<void>
}

const sources = {
  preset: 'windowPreset',
  catalog: 'windowCatalog',
  fallback: 'windowFallback',
} as const

/** Keep the provider capacity, selected window and usable input distinct. */
export function ContextWindow({
  analysis: { contextWindow, windowPolicy, budget, maxInputTokens },
  settings,
}: {
  analysis: ContextAnalysis
  settings?: ContextWindowSettings
}) {
  const { t } = useLocale()
  const manual = typeof windowPolicy?.preference === 'number'
  return (
    <div className="ha-context-model">
      <dl className="grid gap-1">
        {contextWindow && (
          <div>
            <dt>{t('contextWindow')}</dt>
            <dd>
              <TokenCount value={contextWindow} />
            </dd>
          </div>
        )}
        {windowPolicy && (
          <div>
            <dt>{t('windowSource')}</dt>
            <dd>{t(manual ? 'windowManual' : sources[windowPolicy.source])}</dd>
          </div>
        )}
        {budget?.resolvedWindow && (
          <>
            <div>
              <dt>{t('windowCurrent')}</dt>
              <dd>
                <TokenCount value={budget.resolvedWindow} />
              </dd>
            </div>
            <div>
              <dt>{t('windowReserve')}</dt>
              <dd>
                <TokenCount value={budget.resolvedWindow - budget.inputLimit} />
              </dd>
            </div>
          </>
        )}
      </dl>
      {maxInputTokens && maxInputTokens === budget?.inputLimit && (
        <p className="ha-context-note">{t('windowInputCap')}</p>
      )}
      {!contextWindow ? (
        <p className="ha-context-note">{t('contextWindowUnknown')}</p>
      ) : !windowPolicy ? (
        <p className="ha-context-note">{t('contextWindowHint')}</p>
      ) : null}
      {windowPolicy && settings && (
        <WindowEditor
          key={JSON.stringify([settings.model, windowPolicy])}
          policy={windowPolicy}
          settings={settings}
        />
      )}
    </div>
  )
}

type Mode = 'standard' | 'extended' | 'custom'

function WindowEditor({
  policy: { standard, extended, preference },
  settings: { model, pending, save },
}: {
  policy: ContextWindowPolicy
  settings: ContextWindowSettings
}) {
  const { t, formatTokens, errorText } = useLocale()
  const hint = useId()
  const [mode, setMode] = useState<Mode>(
    typeof preference === 'number'
      ? 'custom'
      : preference === 'extended' && extended
        ? 'extended'
        : 'standard',
  )
  const [value, setValue] = useState(typeof preference === 'number' ? String(preference) : '')
  const [submitting, setSubmitting] = useState(false)
  const busy = submitting || pending
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const max = extended ?? standard ?? maximumContextWindow
  const tokens = /^\d+$/.test(value) ? Number(value) : NaN
  const invalid = mode === 'custom' && (!isContextWindow(tokens) || tokens > max)
  const next = mode === 'custom' ? tokens : mode === 'extended' ? 'extended' : null
  const canSave = !busy && !invalid && next !== (preference ?? null)
  const items: { value: Mode; label: string }[] = [
    {
      value: 'standard',
      label:
        t('windowStandard') + ' · ' + (standard ? formatTokens(standard, 'compact') : t('windowFallback')),
    },
  ]
  if (extended)
    items.push({ value: 'extended', label: t('windowExtended') + ' · ' + formatTokens(extended, 'compact') })
  items.push({ value: 'custom', label: t('windowCustom') })

  async function submit() {
    if (!canSave) return
    controller.current = new AbortController()
    const { signal } = controller.current
    setSubmitting(true)
    setError('')
    try {
      await save({ model, window: next }, signal)
    } catch (error) {
      if (!signal.aborted) setError(errorText(error))
    } finally {
      if (!signal.aborted) setSubmitting(false)
    }
  }

  return (
    <form
      className="mt-1.5 grid min-w-0 gap-2 text-foreground"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault()
        // This portal lives in the composer tree. Saving must never send the draft.
        event.stopPropagation()
        void submit()
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <OptionSelect
          aria-label={t('windowMode')}
          disabled={busy}
          items={items}
          value={mode}
          onValueChange={(next) => {
            setMode(next)
            setError('')
          }}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!canSave}>
          {t(busy ? 'connectionSaving' : 'windowSave')}
        </Button>
      </div>
      {mode === 'custom' && (
        <>
          <Input
            aria-label={t('windowCustomLabel')}
            aria-describedby={hint}
            aria-invalid={invalid && !!value}
            autoComplete="off"
            inputMode="numeric"
            disabled={busy}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              setError('')
            }}
          />
          <p id={hint} className="ha-context-note">
            {t('windowRange', { min: formatTokens(minimumContextWindow), max: formatTokens(max) })}
          </p>
        </>
      )}
      {error && (
        <p className="ha-failure" role="alert">
          {error}
        </p>
      )}
      <p className="ha-context-note">{t('windowCost')}</p>
    </form>
  )
}
