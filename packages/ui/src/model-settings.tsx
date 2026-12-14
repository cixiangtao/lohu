import { useLocale } from './locale.js'
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Cpu, ExternalLink } from 'lucide-react'
import {
  newCompatibleProvider,
  newCustomProvider,
  parseModelReference,
  type ModelProviderDefinition,
  type ModelSettingsUpdate,
} from '@lohu/protocol'
import {
  CustomModelFields,
  customModelDraft,
  modelSettingsFor,
  type CustomModelDraft,
} from './custom-model-fields.js'
import { Field, FieldDescription, FieldGroup, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { ModelOrder } from './model-order.js'
import { Button, Input } from './primitives.js'
import { WebSearchField, type WebSearchPreference } from './web-search-field.js'

/** A service listed in Settings. The host owns transport and credential storage. */
export interface ModelConnection extends Partial<
  Pick<ModelProviderDefinition, 'custom' | 'models' | 'remoteCatalog'>
> {
  id: string
  name: string
  keyUrl?: string
  baseURL?: string
  hasApiKey?: boolean
  supportsWebSearch?: boolean
  remove?: (signal: AbortSignal) => Promise<void>
  load: (signal: AbortSignal, provider: string) => Promise<{ hasApiKey: boolean }>
  loadModels?: (provider: string, signal: AbortSignal) => Promise<string[]>
  save: (draft: ModelSettingsUpdate, signal: AbortSignal) => Promise<void>
  test: (draft: ModelSettingsUpdate, signal: AbortSignal) => Promise<void>
}

export function ModelConnections({
  connections,
  initialConnection,
  webSearch,
}: {
  connections: readonly ModelConnection[]
  initialConnection?: string
  webSearch?: WebSearchPreference
}) {
  const { t } = useLocale()
  const searchProvider = parseModelReference(webSearch?.settings?.model)?.provider
  return (
    <>
      <ul className="ha-connections" aria-label={t('providers')}>
        {connections.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            initiallyOpen={connection.id === initialConnection}
            usedForWebSearch={connection.id === searchProvider}
          />
        ))}
      </ul>
      {webSearch && <WebSearchField connections={connections} {...webSearch} />}
    </>
  )
}

type ConnectionState =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ready'; hasApiKey: boolean }

function ConnectionRow({
  connection,
  initiallyOpen,
  usedForWebSearch,
}: {
  connection: ModelConnection
  initiallyOpen: boolean
  usedForWebSearch: boolean
}) {
  const { t, errorText } = useLocale()
  const { id: provider, name, keyUrl, baseURL, custom, load, save, test } = connection
  const creating = provider === newCustomProvider || provider === newCompatibleProvider
  const customizable = creating || Boolean(custom)
  const [expanded, setExpanded] = useState(initiallyOpen)
  const [state, setState] = useState<ConnectionState>(
    creating ? { kind: 'ready', hasApiKey: false } : { kind: 'loading' },
  )
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState<'test' | 'save' | 'remove'>()
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const [notice, setNotice] = useState<{ ok: true } | { ok: false; error: unknown }>()
  const [savedName, setSavedName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [order, setOrder] = useState<string[]>()
  const [draft, setDraft] = useState(() => customModelDraft(creating ? undefined : connection))
  const lifecycle = useRef<AbortController | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const cancelRemoval = useRef<HTMLButtonElement>(null)
  const id = useId()
  const contentId = id + '-connection'
  const keyId = id + '-key'
  const keyHint = id + '-key-hint'

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    if (!creating)
      void load(controller.signal, provider).then(
        ({ hasApiKey }) => {
          if (!controller.signal.aborted) setState({ kind: 'ready', hasApiKey })
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setState({ kind: 'failed', error })
        },
      )
    return () => controller.abort()
  }, [load, provider, attempt, creating])

  useEffect(() => {
    if (savedName) toggle.current?.focus()
  }, [savedName])
  useEffect(() => {
    if (confirmRemoval) {
      cancelRemoval.current?.focus()
      cancelRemoval.current?.closest('fieldset')?.scrollIntoView({ block: 'nearest' })
    }
  }, [confirmRemoval])

  const hasApiKey = connection.hasApiKey ?? (state.kind === 'ready' && state.hasApiKey)
  const configured = hasApiKey || custom?.auth === 'none'
  const fields = modelSettingsFor(draft)
  const changedEndpoint = Boolean(
    custom &&
    (fields.baseURL !== baseURL ||
      fields.protocol !== custom.protocol ||
      fields.requestPath !== custom.requestPath),
  )
  const useSavedKey = hasApiKey && !changedEndpoint
  const modelTest = customizable && fields.modelIds.length > 0
  const status =
    state.kind === 'loading'
      ? t('connectionLoading')
      : state.kind === 'failed'
        ? t('connectionLoadFailed')
        : configured
          ? t('connectionConfigured')
          : t('connectionMissing')
  const action = expanded
    ? t('collapseConnection')
    : creating
      ? t('addConnection')
      : configured
        ? t('manageConnection')
        : t('configureConnection')
  const canTest = customizable
    ? Boolean(
        fields.baseURL &&
        (useSavedKey || apiKey.trim() || draft.auth === 'none') &&
        (draft.auth !== 'header' || fields.keyHeader),
      )
    : Boolean(hasApiKey || apiKey.trim())
  const canSave = customizable ? canTest : Boolean(apiKey.trim() || (configured && order))
  const remoteOrder = !modelTest && connection.remoteCatalog && configured && !changedEndpoint

  function changeDraft(patch: Partial<CustomModelDraft>) {
    if ('modelText' in patch || 'baseURL' in patch || 'protocol' in patch || 'requestPath' in patch)
      setOrder(undefined)
    if ('baseURL' in patch || 'protocol' in patch || 'requestPath' in patch || patch.auth === 'none')
      setApiKey('')
    setDraft((previous) => ({ ...previous, ...patch }))
    setNotice(undefined)
  }

  function toggleConnection() {
    setExpanded(!expanded)
    setConfirmRemoval(false)
    setNotice(undefined)
    setSavedName('')
    setOrder(undefined)
    setApiKey('')
    setDraft(customModelDraft(creating ? undefined : connection))
  }

  async function submit(action: 'test' | 'save' | 'remove') {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || busy) return
    setBusy(action)
    setNotice(undefined)
    const update: ModelSettingsUpdate = customizable
      ? { ...fields, provider: creating || changedEndpoint ? newCustomProvider : provider, apiKey }
      : { provider, apiKey }
    if (order && !changedEndpoint) update.modelOrder = order
    try {
      if (action === 'remove') {
        if (!connection.remove || !confirmRemoval || !configured || creating) return
        await connection.remove(signal)
        if (!signal.aborted) {
          setState({ kind: 'ready', hasApiKey: false })
          toggleConnection()
          toggle.current?.focus()
        }
      } else if (action === 'test') {
        await test(update, signal)
        if (!signal.aborted) setNotice({ ok: true })
      } else {
        await save(update, signal)
        if (!signal.aborted) {
          if (!creating && !changedEndpoint)
            setState({ kind: 'ready', hasApiKey: !customizable || draft.auth !== 'none' })
          setExpanded(false)
          setApiKey('')
          setSavedName(customizable ? fields.name.trim() || fields.baseURL : name)
        }
      }
    } catch (error) {
      if (!signal.aborted) setNotice({ ok: false, error })
    } finally {
      if (!signal.aborted) setBusy(undefined)
    }
  }

  const keyField = (
    <Field className="ha-settings-field" data-disabled={Boolean(busy)}>
      <FieldLabel htmlFor={keyId}>API Key</FieldLabel>
      <Input
        id={keyId}
        type="password"
        value={apiKey}
        placeholder={useSavedKey ? t('storedKeyPlaceholder') : t('keyPlaceholder', { name })}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={keyHint}
        maxLength={4096}
        disabled={Boolean(busy)}
        onChange={(event) => {
          setApiKey(event.target.value)
          setNotice(undefined)
        }}
      />
      <div className="ha-connection-help">
        <FieldDescription className="ha-settings-hint" id={keyHint}>
          {t('keyStorageHelp')}
        </FieldDescription>
        {keyUrl && (
          <a className="ha-settings-link" href={keyUrl} target="_blank" rel="noreferrer">
            {t('getApiKey')} <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </Field>
  )

  return (
    <li className="ha-connection">
      <div className="ha-connection-row">
        <div className="ha-connection-symbol">
          <Cpu size={18} aria-hidden="true" />
        </div>
        <div className="ha-connection-info">
          <strong>{name}</strong>
          {baseURL && <span className="ha-settings-hint">{baseURL}</span>}
          {!creating && (
            <span className="ha-connection-status" data-configured={configured}>
              {status}
            </span>
          )}
        </div>
        <Button
          ref={toggle}
          className="ha-connection-toggle"
          variant="ghost"
          disabled={Boolean(busy)}
          aria-label={
            creating && !expanded ? t('addCustomProvider') : t('connectionAction', { action, name })
          }
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={toggleConnection}
        >
          {action} <ChevronDown data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
      {savedName && (
        <output className="ha-settings-success ha-connection-feedback">
          {t('connectionSaved', { name: savedName })}
        </output>
      )}
      <div id={contentId} className="ha-connection-content" hidden={!expanded}>
        {expanded && state.kind === 'loading' && <output>{t('connectionLoadingDetails')}</output>}
        {expanded && state.kind === 'failed' && (
          <div className="ha-connection-form">
            <Alert>{errorText(state.error)}</Alert>
            <Button
              variant="outline"
              onClick={() => {
                setState({ kind: 'loading' })
                retry(attempt + 1)
              }}
            >
              {t('connectionReload')}
            </Button>
          </div>
        )}
        {expanded && state.kind === 'ready' && (
          <form
            className="ha-connection-form"
            aria-busy={Boolean(busy)}
            onSubmit={(event) => {
              event.preventDefault()
              if (canSave && !confirmRemoval) void submit('save')
            }}
          >
            <FieldGroup>
              {customizable ? (
                <CustomModelFields id={id} draft={draft} change={changeDraft} disabled={Boolean(busy)}>
                  {draft.auth !== 'none' && keyField}
                </CustomModelFields>
              ) : (
                keyField
              )}
            </FieldGroup>
            <ModelOrder
              provider={provider}
              name={name}
              disabled={Boolean(busy)}
              models={
                customizable ? fields.modelIds.map((id) => ({ id, label: id })) : (connection.models ?? [])
              }
              load={remoteOrder ? connection.loadModels : undefined}
              order={order}
              onChange={(ids) => {
                if (modelTest) changeDraft({ modelText: ids.join('\n') })
                else {
                  setOrder(ids)
                  setNotice(undefined)
                }
              }}
            />
            {modelTest && (
              <p className="ha-settings-hint">{t('providerProbeHint', { model: fields.modelIds[0] })}</p>
            )}
            {notice &&
              (notice.ok ? (
                <output className="ha-settings-success">
                  {t(modelTest ? 'providerProbePassed' : 'connectionTestPassed')}
                </output>
              ) : (
                <Alert>{errorText(notice.error)}</Alert>
              ))}
            {confirmRemoval && configured ? (
              <fieldset className="ha-remove-connection" aria-label={t('removeConnection')}>
                <p>{t('confirmRemoveConnection', { name })}</p>
                {usedForWebSearch && <p>{t('webSearchResetOnRemoval')}</p>}
                <div className="ha-settings-actions">
                  <Button
                    ref={cancelRemoval}
                    type="button"
                    variant="ghost"
                    disabled={Boolean(busy)}
                    onClick={() => setConfirmRemoval(false)}
                  >
                    {t('cancelExtensionEdit')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={Boolean(busy)}
                    onClick={() => void submit('remove')}
                  >
                    {t('removeConnection')}
                  </Button>
                </div>
              </fieldset>
            ) : (
              <div className="ha-settings-actions">
                {connection.remove && configured && !creating && (
                  <Button
                    type="button"
                    className="ha-disconnect"
                    variant="ghost"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setNotice(undefined)
                      setConfirmRemoval(true)
                    }}
                  >
                    {t('removeConnection')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={!canTest || Boolean(busy)}
                  onClick={() => void submit('test')}
                >
                  {busy === 'test' ? t('connectionTesting') : t('connectionTest')}
                </Button>
                <Button type="submit" disabled={!canSave || Boolean(busy)}>
                  {busy === 'save'
                    ? t('connectionSaving')
                    : t(changedEndpoint ? 'providerSaveAsNew' : 'connectionSave')}
                </Button>
              </div>
            )}
          </form>
        )}
      </div>
    </li>
  )
}
