import { BookOpen } from 'lucide-react'
import type { SkillSummary } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Alert, Button } from './primitives.js'
import { useSettingsItems } from './settings-items.js'

const skillGroups = [
  { source: 'workspace', label: 'skillFromWorkspace' },
  { source: 'global', label: 'skillFromGlobal' },
  { source: 'plugin', label: 'skillFromPlugin' },
] as const

/** Shows every discovered source and the availability of each skill in the active workspace. */
export function SkillSettingsPanel({
  workspace,
  defaultForNew,
  load,
  change,
  onUse,
}: {
  workspace: string
  defaultForNew?: boolean
  load: (signal: AbortSignal) => Promise<SkillSummary[]>
  change: (name: string, enabled: boolean, signal: AbortSignal) => Promise<SkillSummary[]>
  onUse: (name: string) => void
}) {
  const { t, errorText } = useLocale()
  const state = useSettingsItems(load)
  const { items } = state
  return (
    <div className="ha-extension-list">
      <p className="ha-settings-hint">
        {t(defaultForNew ? 'skillDefaultScope' : 'skillScope', { workspace })}
      </p>
      {state.error !== undefined && (
        <Alert>
          {errorText(state.error)}{' '}
          <Button variant="ghost" size="sm" onClick={() => state.reload()}>
            {t('connectionReload')}
          </Button>
        </Alert>
      )}
      {!state.items && !state.error && <output>{t('connectionLoading')}</output>}
      {items &&
        skillGroups.map(({ source, label }) => {
          const skills = items.filter((skill) => skill.source === source)
          return (
            <section key={source} className="ha-skill-group">
              <h4>{t(label)}</h4>
              {skills.length ? (
                <ul className="ha-connections" aria-label={t(label)}>
                  {skills.map(({ name, description, enabled, plugin, shadowed }) => (
                    <li className="ha-connection" key={plugin ? `${plugin}/${name}` : name}>
                      <div className="ha-connection-row ha-extension-row">
                        <div className="ha-connection-symbol">
                          <BookOpen size={18} aria-hidden="true" />
                        </div>
                        <div className="ha-connection-info">
                          <strong>{name}</strong>
                          <span className="ha-connection-status" data-configured={enabled}>
                            {plugin && `${plugin} · `}
                            {t(
                              shadowed ? 'skillShadowed' : enabled ? 'extensionEnabled' : 'extensionDisabled',
                            )}
                          </span>
                          <span className="ha-settings-hint">{description}</span>
                        </div>
                      </div>
                      {!shadowed && (
                        <div className="ha-extension-actions">
                          {enabled && (
                            <Button size="sm" variant="outline" onClick={() => onUse(name)}>
                              {t('skillUse')}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={state.busy}
                            onClick={() =>
                              void state.run((signal) => change(name, !enabled, signal), state.replace)
                            }
                          >
                            {t(enabled ? 'disableExtension' : 'enableExtension')}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ha-settings-hint">{t('skillGroupEmpty')}</p>
              )}
            </section>
          )
        })}
    </div>
  )
}
