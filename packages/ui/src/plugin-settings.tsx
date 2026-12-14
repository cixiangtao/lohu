import { useState } from 'react'
import { FolderPlus, Package } from 'lucide-react'
import { messageText, type AgentPluginSummary } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Alert, Button } from './primitives.js'
import { useSettingsItems } from './settings-items.js'

export interface PluginSettingsPanelProps {
  load: (signal: AbortSignal) => Promise<AgentPluginSummary[]>
  importFolder: (signal: AbortSignal) => Promise<AgentPluginSummary[] | null>
  change: (
    action: { operation: 'toggle'; id: string; enabled: boolean } | { operation: 'remove'; id: string },
    signal: AbortSignal,
  ) => Promise<AgentPluginSummary[]>
}

/** Imports and enables a portable package through host-controlled actions. */
export function PluginSettingsPanel({ load, importFolder, change }: PluginSettingsPanelProps) {
  const { locale, t, errorText } = useLocale()
  const state = useSettingsItems(load)
  const [confirmRemoval, setConfirmRemoval] = useState<string>()
  return (
    <div className="ha-extension-list">
      <p className="ha-settings-hint">{t('pluginImportHelp')}</p>
      <div className="ha-extension-toolbar">
        <Button
          size="sm"
          variant="outline"
          disabled={state.busy || !state.items}
          onClick={() =>
            void state.run(importFolder, (next) => {
              if (next) state.replace(next)
            })
          }
        >
          <FolderPlus data-icon="inline-start" aria-hidden="true" />
          {t('pluginImport')}
        </Button>
      </div>
      {state.error !== undefined && (
        <Alert>
          {errorText(state.error)}{' '}
          <Button variant="ghost" size="sm" onClick={() => state.reload()}>
            {t('connectionReload')}
          </Button>
        </Alert>
      )}
      {!state.items && !state.error && <output>{t('connectionLoading')}</output>}
      {state.items?.length === 0 && <p className="ha-settings-hint">{t('pluginEmpty')}</p>}
      <ul className="ha-connections" aria-label={t('pluginSettings')}>
        {state.items?.map((item) => (
          <li className="ha-connection" key={item.id}>
            <div className="ha-connection-row ha-extension-row">
              <div className="ha-connection-symbol">
                <Package size={18} aria-hidden="true" />
              </div>
              <div className="ha-connection-info">
                <strong>{item.name}</strong>
                <span className="ha-connection-status" data-configured={item.enabled}>
                  {item.version ? `${item.version} · ` : ''}
                  {t(item.enabled ? 'extensionEnabled' : 'extensionDisabled')}
                </span>
                {item.description && <span className="ha-settings-hint">{item.description}</span>}
                <span className="ha-settings-hint" title={item.directory}>
                  {item.directory}
                </span>
              </div>
            </div>
            <div className="ha-extension-catalog">
              <span>
                {item.hasSkills && 'Skills · '}
                {t('pluginMcpCount', { count: item.mcpServers.length })}
              </span>
              {item.mcpServers.length > 0 && (
                <ul>
                  {item.mcpServers.map((server) => (
                    <li key={server}>
                      <code>{server}</code>
                    </li>
                  ))}
                </ul>
              )}
              {item.issues.length > 0 && (
                <ul>
                  {item.issues.map((issue, index) => (
                    <li key={index} className="ha-settings-hint">
                      {messageText(issue, locale)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="ha-extension-actions ha-plugin-actions">
              <Button
                variant={item.enabled ? 'ghost' : 'outline'}
                size="sm"
                disabled={state.busy}
                onClick={() =>
                  void state.run(
                    (signal) => change({ operation: 'toggle', id: item.id, enabled: !item.enabled }, signal),
                    state.replace,
                  )
                }
              >
                {t(item.enabled ? 'disableExtension' : 'enableExtension')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={state.busy}
                onClick={() => setConfirmRemoval(item.id)}
              >
                {t('removeExtension')}
              </Button>
            </div>
            {confirmRemoval === item.id && (
              <div className="ha-extension-confirm">
                <p>{t('pluginRemoveConfirm', { name: item.name })}</p>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void state.run(
                      (signal) => change({ operation: 'remove', id: item.id }, signal),
                      (next) => {
                        state.replace(next)
                        setConfirmRemoval(undefined)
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
