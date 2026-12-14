import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { BookOpen, Network, Package, Palette, Plug, Settings, SlidersHorizontal } from 'lucide-react'
import type { ComputerAccess, Locale, WorkAccess } from '@lohu/protocol'
import { FieldGroup } from './components/field.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/tabs.js'
import { useMediaQuery } from './hooks/use-media-query.js'
import { useLocale, workAccessOptions } from './locale.js'
import { ModelConnections, type ModelConnection } from './model-settings.js'
import {
  Alert,
  Button,
  ColorPicker,
  Dialog,
  PreferenceSelect,
  SegmentedControl,
  type PreferenceOption,
} from './primitives.js'
import type { WebSearchPreference } from './web-search-field.js'
import {
  themeAccents,
  readingLayouts,
  type ReadingLayout,
  type HexColor,
  type ThemeAccentChoice,
} from './theme.js'

type Appearance = 'light' | 'dark'

interface AccessPreference<T> {
  load: (signal: AbortSignal) => Promise<T>
  save: (access: T) => Promise<T>
}

interface SettingsSectionsProps {
  connections: readonly ModelConnection[]
  webSearch?: WebSearchPreference
  initialConnection?: string
  onLocaleChange?: (locale: Locale) => void
  computerAccess?: AccessPreference<ComputerAccess>
  workAccess?: AccessPreference<WorkAccess>
  sessionWorkPermissions?: boolean
  appearance?: {
    value: Appearance
    onChange: (appearance: Appearance) => void
    reading?: { value: ReadingLayout; onChange: (layout: ReadingLayout) => void }
    accent?: {
      value: ThemeAccentChoice
      onChange: (accent: ThemeAccentChoice) => void
      customColor: HexColor
      onCustomColorChange: (color: HexColor) => void
    }
  }
  extensionPanels?: Partial<Record<'mcp' | 'skills' | 'plugins', ReactNode>>
}

const extensionSections = [
  { id: 'mcp', label: 'mcpSettings', icon: Network },
  { id: 'skills', label: 'skillSettings', icon: BookOpen },
  { id: 'plugins', label: 'pluginSettings', icon: Package },
] as const

interface SettingsDialogProps extends SettingsSectionsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  showTrigger?: boolean
  finalFocus?: ComponentProps<typeof Dialog>['finalFocus']
}

/** Opens settings from a host-controlled placement. */
export function SettingsButton(props: Pick<ComponentProps<typeof Button>, 'onClick' | 'ref'>) {
  const { t } = useLocale()
  return (
    <Button
      {...props}
      className="ha-settings-trigger"
      variant="ghost"
      aria-label={t('settings')}
      aria-haspopup="dialog"
    >
      <Settings data-icon="inline-start" aria-hidden="true" />
      <span>{t('settings')}</span>
    </Button>
  )
}

/** Opens the workbench settings. An initial connection opens the model section and expands its row. */
export function SettingsDialog({
  open,
  onOpenChange,
  showTrigger = true,
  finalFocus,
  ...sections
}: SettingsDialogProps) {
  const { t } = useLocale()
  return (
    <Dialog
      title={t('settings')}
      className="ha-settings-dialog"
      open={open}
      onOpenChange={onOpenChange}
      finalFocus={finalFocus}
      trigger={showTrigger ? <SettingsButton /> : undefined}
    >
      {open && <SettingsSections {...sections} />}
    </Dialog>
  )
}

function SettingsSections({
  connections,
  webSearch,
  initialConnection,
  onLocaleChange,
  computerAccess,
  workAccess,
  sessionWorkPermissions,
  appearance,
  extensionPanels,
}: SettingsSectionsProps) {
  const { locale, t } = useLocale()
  const compact = useMediaQuery('(max-width: 639px)')
  const general = Boolean(onLocaleChange || workAccess || computerAccess)
  const defaultSection = general ? 'general' : appearance ? 'theme' : 'connections'
  const initialSection = initialConnection ? 'connections' : defaultSection
  const [showConnections, setShowConnections] = useState(initialSection === 'connections')
  const extensionTabs = extensionSections.filter(({ id }) => extensionPanels?.[id])

  return (
    <Tabs
      className="ha-settings"
      orientation={compact ? 'horizontal' : 'vertical'}
      defaultValue={initialSection}
      onValueChange={(value) => {
        if (value === 'connections') setShowConnections(true)
      }}
    >
      <TabsList className="ha-settings-nav" aria-label={t('settingsSections')} activateOnFocus>
        {general && (
          <TabsTrigger value="general">
            <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
            {t('generalSettings')}
          </TabsTrigger>
        )}
        {appearance && (
          <TabsTrigger value="theme">
            <Palette data-icon="inline-start" aria-hidden="true" />
            {t('themeSettings')}
          </TabsTrigger>
        )}
        <TabsTrigger value="connections">
          <Plug data-icon="inline-start" aria-hidden="true" />
          {t('modelConnections')}
        </TabsTrigger>
        {extensionTabs.map(({ id, label, icon: Icon }) => (
          <TabsTrigger value={id} key={id}>
            <Icon data-icon="inline-start" aria-hidden="true" />
            {t(label)}
          </TabsTrigger>
        ))}
      </TabsList>
      {general && (
        <TabsContent className="ha-settings-panel" value="general">
          <header className="ha-settings-heading">
            <h3>{t('generalSettings')}</h3>
          </header>
          <FieldGroup className="ha-settings-preferences">
            {onLocaleChange && (
              <PreferenceSelect
                label={t('language')}
                value={locale}
                onChange={onLocaleChange}
                options={languageOptions}
              />
            )}
            {workAccess ? (
              <AccessField<WorkAccess>
                {...workAccess}
                label={t(sessionWorkPermissions ? 'defaultWorkAccess' : 'workAccess')}
                description={t(sessionWorkPermissions ? 'defaultWorkAccessHelp' : 'workAccessHelp')}
                options={workAccessOptions(t)}
              />
            ) : (
              computerAccess && (
                <AccessField<ComputerAccess>
                  {...computerAccess}
                  label={t('computerAccess')}
                  description={t('computerAccessHelp')}
                  options={[
                    { value: 'ask', label: t('computerAccessAsk') },
                    { value: 'full', label: t('computerAccessFull') },
                  ]}
                />
              )
            )}
          </FieldGroup>
        </TabsContent>
      )}
      {appearance && (
        <TabsContent className="ha-settings-panel" value="theme">
          <header className="ha-settings-heading">
            <h3>{t('themeSettings')}</h3>
          </header>
          <FieldGroup className="ha-settings-preferences">
            <SegmentedControl
              className="ha-appearance"
              aria-label={t('appearance')}
              value={appearance.value}
              onValueChange={appearance.onChange}
              items={(['light', 'dark'] as const).map((theme) => ({
                value: theme,
                label: (
                  <>
                    <span aria-hidden="true" className="ha-theme-preview" data-preview={theme}>
                      <i />
                      <i />
                      <i />
                    </span>
                    {t(theme === 'light' ? 'lightTheme' : 'darkTheme')}
                  </>
                ),
              }))}
            />
            {appearance.accent && (
              <>
                <PreferenceSelect<ThemeAccentChoice>
                  label={t('themeAccent')}
                  value={appearance.accent.value}
                  onChange={appearance.accent.onChange}
                  options={[
                    ...themeAccents.map((value) => ({
                      value,
                      label: t(`themeAccent.${value}`),
                      swatch: value,
                    })),
                    {
                      value: 'custom',
                      label: t('themeAccent.custom'),
                      swatch: appearance.accent.customColor,
                    },
                  ]}
                />
                {appearance.accent.value === 'custom' && (
                  <div className="ha-custom-accent">
                    <ColorPicker
                      value={appearance.accent.customColor}
                      onChange={appearance.accent.onCustomColorChange}
                    />
                  </div>
                )}
              </>
            )}
            {appearance.reading && (
              <>
                <div className="ha-reading-control">
                  <span>{t('readingLayout')}</span>
                  <SegmentedControl
                    size="sm"
                    spacing={0}
                    aria-label={t('readingLayout')}
                    value={appearance.reading.value}
                    onValueChange={appearance.reading.onChange}
                    items={readingLayouts.map((value) => ({ value, label: t(`reading.${value}`) }))}
                  />
                </div>
                <p className="ha-reading-sample">{t('readingSample')}</p>
              </>
            )}
          </FieldGroup>
        </TabsContent>
      )}
      <TabsContent className="ha-settings-panel" value="connections" keepMounted>
        <header className="ha-settings-heading">
          <h3>{t('modelConnections')}</h3>
          <p>{t('modelConnectionsHelp')}</p>
        </header>
        {showConnections && (
          <ModelConnections
            connections={connections}
            initialConnection={initialConnection}
            webSearch={webSearch}
          />
        )}
      </TabsContent>
      {extensionTabs.map(({ id, label }) => (
        <TabsContent className="ha-settings-panel" value={id} key={id}>
          <header className="ha-settings-heading">
            <h3>{t(label)}</h3>
          </header>
          {extensionPanels?.[id]}
        </TabsContent>
      ))}
    </Tabs>
  )
}

function AccessField<T extends string>({
  load,
  save,
  label,
  description,
  options,
}: AccessPreference<T> & { label: string; description: string; options: PreferenceOption<T>[] }) {
  const { t, errorText } = useLocale()
  const [access, setAccess] = useState<T>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>()

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setAccess(value)
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) setError(reason)
      },
    )
    return () => controller.abort()
  }, [load])

  async function change(next: T) {
    if (saving || next === access) return
    setSaving(true)
    setError(undefined)
    try {
      setAccess(await save(next))
    } catch (reason) {
      setError(reason)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {access ? (
        <PreferenceSelect<T>
          label={label}
          description={description}
          value={access}
          onChange={(next) => void change(next)}
          disabled={saving}
          options={options}
        />
      ) : error === undefined ? (
        <output>{t('accessLoading')}</output>
      ) : null}
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
    </>
  )
}

const languageOptions: readonly PreferenceOption<Locale>[] = [
  { value: 'zh-CN', label: '简体中文', lang: 'zh-CN' },
  { value: 'en', label: 'English', lang: 'en' },
]
