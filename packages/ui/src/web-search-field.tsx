import { useEffect, useId, useRef, useState } from 'react'
import {
  isProviderModelId,
  modelReference,
  parseModelReference,
  type WebSearchSettings,
} from '@lohu/protocol'
import { Field, FieldDescription, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'
import type { ModelConnection } from './model-settings.js'
import { OptionSelect } from './option-select.js'
import { Button, Input } from './primitives.js'

export interface WebSearchPreference {
  settings?: WebSearchSettings
  save: (value: WebSearchSettings | null, signal: AbortSignal) => Promise<void>
}

interface SearchDraft {
  mode: WebSearchSettings['mode'] | 'follow'
  choice: string | null
  customId: string
}

/** The host supplies the saved policy. A different provider is never selected implicitly. */
export function WebSearchField({
  connections,
  settings,
  save,
}: WebSearchPreference & { connections: readonly ModelConnection[] }) {
  const { t, errorText } = useLocale()
  const id = useId()
  const [draft, setDraft] = useState<SearchDraft>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ ok: true } | { ok: false; error: unknown }>()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const providers = connections.filter((item) => item.supportsWebSearch && item.hasApiKey)
  const choices = providers.flatMap(({ id, name, models }) => [
    ...(models ?? []).map((model) => ({
      value: modelReference(id, model.id),
      label: name + ' · ' + model.label,
    })),
    // A trailing slash cannot appear in a valid model reference.
    { value: id + '/', label: name + ' · ' + t('otherModelId') },
  ])
  const saved = parseModelReference(settings?.model)
  const preset = choices.find((option) => option.value === settings?.model)
  const current: SearchDraft = draft ?? {
    mode: settings?.mode ?? 'follow',
    choice: preset?.value ?? (saved ? saved.provider + '/' : null),
    customId: !preset && saved ? saved.model : '',
  }
  const { mode, customId } = current
  const choice = choices.find((option) => option.value === current.choice)?.value
  const custom = providers.find((provider) => provider.id + '/' === choice)
  const model = custom
    ? isProviderModelId(customId.trim()) && modelReference(custom.id, customId.trim())
    : choice
  const next = mode === 'follow' ? null : model ? { mode, model } : undefined
  const changed = mode !== (settings?.mode ?? 'follow') || (mode !== 'follow' && model !== settings?.model)
  const canSave = !busy && changed && next !== undefined

  function change(patch: Partial<SearchDraft>) {
    setDraft({ ...current, ...patch })
    setNotice(undefined)
  }

  async function submit() {
    if (!canSave) return
    controller.current = new AbortController()
    const { signal } = controller.current
    setBusy(true)
    setNotice(undefined)
    try {
      await save(next, signal)
      if (!signal.aborted) {
        setDraft(undefined)
        setNotice({ ok: true })
      }
    } catch (error) {
      if (!signal.aborted) setNotice({ ok: false, error })
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return (
    <form
      className="ha-connection-form mt-5"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Field className="ha-settings-field">
        <FieldLabel htmlFor={id}>{t('webSearch')}</FieldLabel>
        <OptionSelect<SearchDraft['mode']>
          id={id}
          items={[
            { value: 'follow', label: t('webSearchFollow') },
            { value: 'fixed', label: t('webSearchFixed') },
            { value: 'fallback', label: t('webSearchFallback') },
          ]}
          value={mode}
          onValueChange={(mode) => change({ mode })}
          disabled={busy}
        />
        <FieldDescription className="ha-settings-hint">
          {t(
            mode === 'follow'
              ? 'webSearchFollowHelp'
              : mode === 'fixed'
                ? 'webSearchFixedHelp'
                : 'webSearchFallbackHelp',
          )}
        </FieldDescription>
      </Field>
      {mode !== 'follow' &&
        (choices.length ? (
          <Field className="ha-settings-field">
            <FieldLabel htmlFor={id + '-target'}>
              {t(mode === 'fixed' ? 'webSearchModel' : 'webSearchBackup')}
            </FieldLabel>
            <OptionSelect
              id={id + '-target'}
              items={choices}
              value={choice ?? null}
              placeholder={t('chooseModel')}
              onValueChange={(choice) => change({ choice, customId: '' })}
              disabled={busy}
            />
          </Field>
        ) : (
          <p className="ha-settings-hint">{t('webSearchConnect')}</p>
        ))}
      {mode !== 'follow' && custom && (
        <Field className="ha-settings-field">
          <FieldLabel htmlFor={id + '-model'}>{t('providerModelId', { name: custom.name })}</FieldLabel>
          <Input
            id={id + '-model'}
            value={customId}
            onChange={(event) => change({ customId: event.target.value })}
            aria-invalid={Boolean(customId && !model)}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
        </Field>
      )}
      {notice &&
        (notice.ok ? (
          <output className="ha-settings-success">{t('webSearchSaved')}</output>
        ) : (
          <Alert>{errorText(notice.error)}</Alert>
        ))}
      {changed && (
        <div className="ha-settings-actions">
          <Button type="submit" disabled={!canSave}>
            {busy ? t('connectionSaving') : t('webSearchSave')}
          </Button>
        </div>
      )}
    </form>
  )
}
