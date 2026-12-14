import { useId, useState } from 'react'
import { Network, Plus } from 'lucide-react'
import {
  LocalizedError,
  type McpCatalogTool,
  type McpConnection,
  type McpConnectionInput,
  type Mode,
} from '@lohu/protocol'
import { Field, FieldDescription, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'
import { OptionSelect } from './option-select.js'
import { Button, Input, Textarea } from './primitives.js'
import { useSettingsItems } from './settings-items.js'

export interface McpSettingsPanelProps {
  load: (signal: AbortSignal) => Promise<McpConnection[]>
  change: (
    value:
      | (McpConnectionInput & { operation: 'save'; edit: boolean; revision?: string })
      | { operation: 'toggle'; name: string; enabled: boolean }
      | { operation: 'scope'; name: string; revision: string; modes: Mode[]; chatReadOnlyTools?: string[] }
      | { operation: 'remove'; name: string },
    signal: AbortSignal,
  ) => Promise<McpConnection[]>
  test: (name: string, signal: AbortSignal) => Promise<McpCatalogTool[]>
}

/** Manages the local host's MCP connections and displays discovered tools. */
export function McpSettingsPanel({ load, change, test }: McpSettingsPanelProps) {
  const { t, errorText } = useLocale()
  const state = useSettingsItems(load)
  const [editor, setEditor] = useState<{ connection?: McpConnection }>()
  const [confirmRemoval, setConfirmRemoval] = useState<string>()
  const [catalog, setCatalog] = useState<{ name: string; tools: McpCatalogTool[] }>()

  function save(value: McpConnectionInput) {
    void state.run(
      (signal) =>
        editor?.connection?.source
          ? change(
              {
                operation: 'scope',
                revision: editor.connection.revision,
                name: value.name,
                modes: value.modes,
                chatReadOnlyTools: value.chatReadOnlyTools,
              },
              signal,
            )
          : change(
              {
                ...value,
                operation: 'save',
                edit: Boolean(editor?.connection),
                revision: editor?.connection?.revision,
              },
              signal,
            ),
      (next) => {
        state.replace(next)
        setEditor(undefined)
        setCatalog(undefined)
      },
    )
  }
  return (
    <div className="ha-extension-list">
      <div className="ha-extension-toolbar">
        <Button
          variant="outline"
          size="sm"
          disabled={state.busy || !state.items}
          onClick={() => setEditor({})}
        >
          <Plus data-icon="inline-start" aria-hidden="true" />
          {t('mcpAddConnection')}
        </Button>
      </div>
      {state.error !== undefined && (
        <Alert>
          {errorText(state.error)}{' '}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditor(undefined)
              setCatalog(undefined)
              state.reload()
            }}
          >
            {t('connectionReload')}
          </Button>
        </Alert>
      )}
      {!state.items && !state.error && <output>{t('connectionLoading')}</output>}
      {editor && (
        <McpConnectionForm
          key={editor.connection?.name ?? 'new'}
          initial={editor.connection}
          busy={state.busy}
          onSave={save}
          onCancel={() => setEditor(undefined)}
        />
      )}
      {state.items?.length === 0 && !editor && <p className="ha-settings-hint">{t('mcpEmpty')}</p>}
      <ul className="ha-connections" aria-label={t('mcpSettings')}>
        {state.items?.map((item) => (
          <li key={item.name} className="ha-connection">
            <div className="ha-connection-row ha-extension-row">
              <div className="ha-connection-symbol">
                <Network size={18} aria-hidden="true" />
              </div>
              <div className="ha-connection-info">
                <strong>{item.name}</strong>
                <span
                  className="ha-connection-status"
                  data-configured={item.connected || catalog?.name === item.name}
                >
                  {item.type === 'stdio' ? 'stdio' : 'Streamable HTTP'} ·{' '}
                  {item.modes.map((mode) => (mode === 'chat' ? 'Chat' : 'Work')).join(' / ') ||
                    t('mcpNoMode')}{' '}
                  ·{' '}
                  {t(
                    !item.enabled
                      ? 'extensionDisabled'
                      : item.connected || catalog?.name === item.name
                        ? 'mcpConnected'
                        : 'extensionEnabled',
                  )}
                </span>
                {item.description && <span className="ha-settings-hint">{item.description}</span>}
                {item.source && <span className="ha-settings-hint">{item.source}</span>}
              </div>
            </div>
            <div className="ha-extension-actions">
              {item.enabled && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void state.run(
                      (signal) => test(item.name, signal),
                      (tools) => setCatalog({ name: item.name, tools }),
                    )
                  }
                >
                  {t('mcpTest')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={state.busy}
                onClick={() => setEditor({ connection: item })}
              >
                {t(item.source ? 'mcpModes' : 'editExtension')}
              </Button>
              {!item.source && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={state.busy}
                  onClick={() => setConfirmRemoval(item.name)}
                >
                  {t('removeExtension')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={state.busy}
                onClick={() =>
                  void state.run(
                    (signal) =>
                      change({ operation: 'toggle', name: item.name, enabled: !item.enabled }, signal),
                    (next) => {
                      state.replace(next)
                      if (catalog?.name === item.name) setCatalog(undefined)
                    },
                  )
                }
              >
                {t(item.enabled ? 'disableExtension' : 'enableExtension')}
              </Button>
            </div>
            {catalog?.name === item.name && (
              <div className="ha-extension-catalog">
                <strong>{t('mcpDiscovered', { count: catalog.tools.length })}</strong>
                <ul>
                  {catalog.tools.map((tool) => (
                    <li key={tool.name}>
                      <code>{tool.name}</code>
                      {tool.readOnly && <span className="ha-settings-hint"> · {t('mcpReadOnly')}</span>}
                      {tool.description && <p>{tool.description}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {confirmRemoval === item.name && (
              <div className="ha-extension-confirm">
                <p>{t('mcpRemoveConfirm', { name: item.name })}</p>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void state.run(
                      (signal) => change({ operation: 'remove', name: item.name }, signal),
                      (next) => {
                        state.replace(next)
                        setConfirmRemoval(undefined)
                        if (editor?.connection?.name === item.name) setEditor(undefined)
                      },
                    )
                  }
                >
                  {t('removeExtension')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmRemoval(undefined)}>
                  {t('cancelExtensionEdit')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function McpConnectionForm({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial?: McpConnection
  busy: boolean
  onSave: (input: McpConnectionInput) => void
  onCancel: () => void
}) {
  const { t, errorText } = useLocale()
  const transportId = useId()
  const [type, setType] = useState<McpConnectionInput['type']>(initial?.type ?? 'streamable-http')
  const [modes, setModes] = useState<Mode[]>(initial?.modes ?? ['work'])
  const [trusted, setTrusted] = useState(initial?.chatReadOnlyTools?.join('\n') ?? '')
  const chatReadOnlyTools = modes.includes('chat')
    ? trusted
        .split('\n')
        .map((name) => name.trim())
        .filter(Boolean)
    : []
  const [error, setError] = useState<unknown>()
  return (
    <form
      className="ha-extension-form"
      onSubmit={(event) => {
        event.preventDefault()
        setError(undefined)
        const fields = new FormData(event.currentTarget)
        const value = (name: string) => {
          const field = fields.get(name)
          return typeof field === 'string' ? field : ''
        }
        if (initial?.source) return onSave({ ...initial, modes, chatReadOnlyTools })
        const common = {
          name: initial?.name ?? value('name').trim(),
          description: value('description').trim(),
          enabled: initial?.enabled ?? true,
          modes,
          chatReadOnlyTools,
        }
        try {
          const secrets = value('credentials').trim()
          const credentials = secrets ? (JSON.parse(secrets) as Record<string, string>) : undefined
          if (type === 'stdio') {
            onSave({
              ...common,
              type,
              command: value('command').trim(),
              args: value('args') ? value('args').split('\n') : [],
              cwd: value('cwd').trim() || undefined,
              env: credentials,
            })
          } else onSave({ ...common, type, url: value('url').trim(), headers: credentials })
        } catch {
          setError(new LocalizedError({ code: 'INVALID_MCP_CONNECTION' }))
        }
      }}
    >
      <h4>{initial ? t('mcpEditTitle', { name: initial.name }) : t('mcpAddConnection')}</h4>
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
      {!initial?.source && (
        <>
          {!initial && (
            <Field>
              <FieldLabel>
                {t('extensionName')}
                <Input name="name" required pattern="[A-Za-z0-9_\x2D]+" maxLength={64} />
              </FieldLabel>
            </Field>
          )}
          <Field>
            <FieldLabel>
              {t('extensionDescription')}
              <Input name="description" defaultValue={initial?.description} maxLength={240} />
            </FieldLabel>
          </Field>
          <Field>
            <FieldLabel htmlFor={transportId}>{t('mcpTransport')}</FieldLabel>
            <OptionSelect<McpConnectionInput['type']>
              id={transportId}
              items={[
                { value: 'streamable-http', label: 'Streamable HTTP' },
                { value: 'stdio', label: 'stdio' },
              ]}
              value={type}
              onValueChange={setType}
            />
          </Field>
          {type === 'stdio' ? (
            <>
              <Field>
                <FieldLabel>
                  {t('mcpCommand')}
                  <Input
                    name="command"
                    defaultValue={initial?.type === 'stdio' ? initial.command : ''}
                    required
                  />
                </FieldLabel>
              </Field>
              <Field>
                <FieldLabel>
                  {t('mcpArgs')}
                  <Textarea
                    name="args"
                    defaultValue={initial?.type === 'stdio' ? initial.args.join('\n') : ''}
                    rows={2}
                  />
                </FieldLabel>
              </Field>
              <Field>
                <FieldLabel>
                  {t('mcpCwd')}
                  <Input name="cwd" defaultValue={initial?.type === 'stdio' ? initial.cwd : ''} />
                </FieldLabel>
              </Field>
            </>
          ) : (
            <Field>
              <FieldLabel>
                {t('mcpUrl')}
                <Input
                  name="url"
                  type="url"
                  defaultValue={initial?.type === 'streamable-http' ? initial.url : ''}
                  placeholder="https://example.com/mcp"
                  required
                />
              </FieldLabel>
            </Field>
          )}
          <Field>
            <FieldLabel>
              {t(type === 'stdio' ? 'mcpEnv' : 'mcpHeaders')}
              <Textarea
                key={type}
                name="credentials"
                rows={2}
                placeholder={initial?.hasCredentials ? t('mcpCredentialsStored') : '{}'}
                autoComplete="off"
                spellCheck={false}
              />
            </FieldLabel>
          </Field>
        </>
      )}
      <fieldset className="ha-extension-modes">
        <legend>{t('mcpModes')}</legend>
        {(['chat', 'work'] as const).map((mode) => (
          <Button
            key={mode}
            type="button"
            variant={modes.includes(mode) ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={modes.includes(mode)}
            onClick={() =>
              setModes((current) =>
                current.includes(mode) ? current.filter((value) => value !== mode) : [...current, mode],
              )
            }
          >
            {mode === 'chat' ? 'Chat' : 'Work'}
          </Button>
        ))}
      </fieldset>
      {modes.includes('chat') && (
        <Field>
          <FieldLabel htmlFor={transportId + '-names'}>{t('mcpChatTools')}</FieldLabel>
          <Textarea
            id={transportId + '-names'}
            aria-describedby={transportId + '-help'}
            value={trusted}
            onChange={(event) => setTrusted(event.target.value)}
            rows={3}
          />
          <FieldDescription id={transportId + '-help'}>{t('mcpChatToolsHelp')}</FieldDescription>
        </Field>
      )}
      <div className="ha-extension-actions">
        <Button
          type="submit"
          disabled={busy || !modes.length || (modes.includes('chat') && !chatReadOnlyTools.length)}
        >
          {t('saveExtension')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('cancelExtensionEdit')}
        </Button>
      </div>
    </form>
  )
}
