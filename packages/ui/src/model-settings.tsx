import { useLocale } from './locale.js'
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Cpu, ExternalLink } from 'lucide-react'
import { newCompatibleProvider, type ModelSettingsUpdate } from '@lohu/protocol'
import { Field, FieldDescription, FieldGroup, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { Button, Input } from './primitives.js'

/** A service listed in Settings. The host owns transport and credential storage. */
export interface ModelConnection {
  id: string
  name: string
  keyUrl?: string
  baseURL?: string
  load: (signal: AbortSignal, provider: string) => Promise<{ hasApiKey: boolean }>
  save: (draft: ModelSettingsUpdate, signal: AbortSignal) => Promise<void>
  test: (draft: ModelSettingsUpdate, signal: AbortSignal) => Promise<void>
}

export function ModelConnections({
  connections,
  initialConnection,
}: {
  connections: readonly ModelConnection[]
  initialConnection?: string
}) {
  const { t } = useLocale()
  return (
    <ul className="ha-connections" aria-label={t('providers')}>
      {connections.map((connection) => (
        <ConnectionRow
          key={connection.id}
          connection={connection}
          initiallyOpen={connection.id === initialConnection}
        />
      ))}
    </ul>
  )
}

type ConnectionState =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ready'; hasApiKey: boolean }

function ConnectionRow({
  connection: { id: provider, name, keyUrl, baseURL, load, save, test },
  initiallyOpen,
}: {
  connection: ModelConnection
  initiallyOpen: boolean
}) {
  const { t, errorText } = useLocale()
  const creating = provider === newCompatibleProvider
  const [expanded, setExpanded] = useState(initiallyOpen)
  const [state, setState] = useState<ConnectionState>(
    creating ? { kind: 'ready', hasApiKey: false } : { kind: 'loading' },
  )
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState<'test' | 'save'>()
  const [notice, setNotice] = useState<{ ok: true } | { ok: false; error: unknown }>()
  const [savedName, setSavedName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [address, setAddress] = useState('')
  const [displayName, setDisplayName] = useState('')
  const lifecycle = useRef<AbortController | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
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

  const hasApiKey = state.kind === 'ready' && state.hasApiKey
  const status =
    state.kind === 'loading'
      ? t('connectionLoading')
      : state.kind === 'failed'
        ? t('connectionLoadFailed')
        : hasApiKey
          ? t('connectionConfigured')
          : t('connectionMissing')
  const action = expanded
    ? t('collapseConnection')
    : creating
      ? t('addConnection')
      : hasApiKey
        ? t('manageConnection')
        : t('configureConnection')
  const canSave = Boolean(apiKey.trim() && (!creating || address.trim()))

  function toggleConnection() {
    setExpanded(!expanded)
    setNotice(undefined)
    setSavedName('')
    if (expanded) setApiKey('')
  }

  async function submit(action: 'test' | 'save') {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || busy) return
    setBusy(action)
    setNotice(undefined)
    const draft = creating ? { provider, apiKey, name: displayName, baseURL: address } : { provider, apiKey }
    try {
      if (action === 'test') {
        await test(draft, signal)
        if (!signal.aborted) setNotice({ ok: true })
      } else {
        await save(draft, signal)
        if (!signal.aborted) {
          setState({ kind: 'ready', hasApiKey: !creating })
          setExpanded(false)
          setApiKey('')
          setSavedName(creating ? displayName.trim() || address.trim() : name)
          setAddress('')
          setDisplayName('')
        }
      }
    } catch (error) {
      if (!signal.aborted) setNotice({ ok: false, error })
    } finally {
      if (!signal.aborted) setBusy(undefined)
    }
  }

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
            <span className="ha-connection-status" data-configured={hasApiKey}>
              {status}
            </span>
          )}
        </div>
        <Button
          ref={toggle}
          className="ha-connection-toggle"
          variant="ghost"
          disabled={Boolean(busy)}
          aria-label={t('connectionAction', { action, name })}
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
              if (canSave) void submit('save')
            }}
          >
            <FieldGroup>
              {creating && (
                <>
                  <Field className="ha-settings-field">
                    <FieldLabel htmlFor={id + '-name'}>{t('compatibleName')}</FieldLabel>
                    <Input
                      id={id + '-name'}
                      value={displayName}
                      maxLength={80}
                      disabled={Boolean(busy)}
                      onChange={(event) => setDisplayName(event.target.value)}
                    />
                  </Field>
                  <Field className="ha-settings-field">
                    <FieldLabel htmlFor={id + '-url'}>{t('compatibleBaseURL')}</FieldLabel>
                    <Input
                      id={id + '-url'}
                      type="url"
                      value={address}
                      placeholder="https://api.example.com/v1"
                      aria-describedby={id + '-url-help'}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={2048}
                      required
                      disabled={Boolean(busy)}
                      onChange={(event) => {
                        setAddress(event.target.value)
                        setApiKey('')
                        setNotice(undefined)
                      }}
                    />
                    <FieldDescription className="ha-settings-hint" id={id + '-url-help'}>
                      {t('compatibleURLHint')}
                    </FieldDescription>
                  </Field>
                </>
              )}
              <Field className="ha-settings-field" data-disabled={Boolean(busy)}>
                <FieldLabel htmlFor={keyId}>API Key</FieldLabel>
                <Input
                  id={keyId}
                  type="password"
                  value={apiKey}
                  placeholder={hasApiKey ? t('storedKeyPlaceholder') : t('keyPlaceholder', { name })}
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
            </FieldGroup>
            {notice &&
              (notice.ok ? (
                <output className="ha-settings-success">{t('connectionTestPassed')}</output>
              ) : (
                <Alert>{errorText(notice.error)}</Alert>
              ))}
            <div className="ha-settings-actions">
              <Button
                variant="outline"
                disabled={(!hasApiKey && !canSave) || Boolean(busy)}
                onClick={() => void submit('test')}
              >
                {busy === 'test' ? t('connectionTesting') : t('connectionTest')}
              </Button>
              <Button type="submit" disabled={!canSave || Boolean(busy)}>
                {busy === 'save' ? t('connectionSaving') : t('connectionSave')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </li>
  )
}
