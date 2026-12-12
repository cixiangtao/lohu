import { useLocale, type CopyKey } from './locale.js'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Cpu,
  Gauge,
  Plus,
  Search,
  Settings,
  Star,
  Terminal,
} from 'lucide-react'
import {
  isProviderModelId,
  modelReference,
  parseModelReference,
  type ModelPreset,
  type ModelProviderDefinition,
  type ReasoningEffort,
} from '@lohu/protocol'
import { Field, FieldGroup, FieldLabel } from './components/field.js'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group.js'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './components/select.js'
import { Button, IconButton, Input, Popover } from './primitives.js'

/** A model alias and the capabilities available to the composer. The host supplies the catalog. */
export type ModelOption = ModelPreset
type PickerProvider = Pick<ModelProviderDefinition, 'id' | 'name' | 'remoteCatalog' | 'baseURL'>

interface ModelPickerProps {
  value: string | null
  models: readonly ModelOption[]
  providers?: readonly PickerProvider[]
  loadModels?: (provider: string, signal: AbortSignal) => Promise<string[]>
  configured: boolean
  onChange: (model: string | null, manual?: boolean) => void
  onConfigure?: () => void
  unavailable?: boolean
  disabled?: boolean
  isDefault?: boolean
  onMakeDefault?: () => void
}

function moveOptionFocus(event: KeyboardEvent<HTMLButtonElement>, beforeFirst?: () => void) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const item = event.currentTarget.parentElement
  const next = event.key === 'ArrowDown' ? item?.nextElementSibling : item?.previousElementSibling
  if (next) next.querySelector('button')?.focus()
  else if (event.key === 'ArrowUp') beforeFirst?.()
}

/** Selects the model and its supported reasoning effort for the next task. */
export function ModelPicker({
  value,
  models,
  providers,
  loadModels,
  configured,
  onChange,
  onConfigure,
  unavailable,
  disabled,
  isDefault,
  onMakeDefault,
  reasoningEffort,
  onReasoningEffortChange,
}: ModelPickerProps & {
  reasoningEffort?: ReasoningEffort
  onReasoningEffortChange?: (value?: ReasoningEffort) => void
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const selected = models.find(({ id }) => id === value)
  const ref = parseModelReference(value)
  const connection = providers?.find(({ id, baseURL }) => baseURL && id === ref?.provider)
  const label = unavailable
    ? t('chooseModel')
    : (selected?.label ?? (connection && ref ? ref.model + ' · ' + connection.name : value) ?? t('localMode'))
  const efforts = selected?.reasoningEfforts
  return (
    <div className="ha-model-controls">
      <Popover
        label={t('modelPickerTitle')}
        open={open}
        onOpenChange={setOpen}
        trigger={
          <Button
            className="ha-model-trigger"
            data-unavailable={unavailable || undefined}
            disabled={disabled}
            variant="ghost"
            aria-label={unavailable ? label : t('chooseModelCurrent', { model: label })}
            title={value ?? label}
          >
            {value || unavailable ? (
              <Cpu data-icon="inline-start" aria-hidden="true" />
            ) : (
              <Terminal data-icon="inline-start" aria-hidden="true" />
            )}
            <span className="ha-model-label">{label}</span>
            <ChevronDown data-icon="inline-end" aria-hidden="true" />
          </Button>
        }
      >
        {open && (
          <ModelOptions
            value={value}
            models={models}
            providers={providers}
            loadModels={loadModels}
            configured={configured}
            unavailable={unavailable}
            isDefault={isDefault}
            onMakeDefault={onMakeDefault}
            onConfigure={
              onConfigure &&
              (() => {
                setOpen(false)
                onConfigure()
              })
            }
            onChange={(id, manual) => {
              setOpen(false)
              onChange(id, manual)
            }}
          />
        )}
      </Popover>
      {configured && efforts?.length && onReasoningEffortChange ? (
        <ReasoningPicker
          key={value}
          value={reasoningEffort}
          options={efforts}
          onChange={onReasoningEffortChange}
        />
      ) : null}
    </div>
  )
}

const effortLabels: Record<ReasoningEffort, CopyKey> = {
  none: 'effortOff',
  minimal: 'effortMinimal',
  low: 'effortLow',
  medium: 'effortMedium',
  high: 'effortHigh',
  xhigh: 'effortExtraHigh',
  max: 'effortMax',
}

function ReasoningPicker({
  value,
  options,
  onChange,
}: {
  value?: ReasoningEffort
  options: readonly ReasoningEffort[]
  onChange: (value?: ReasoningEffort) => void
}) {
  const { t } = useLocale()
  const items = [
    { value: 'default' as const, label: t('defaultEffort') },
    ...options.map((effort) => ({ value: effort, label: t(effortLabels[effort]) })),
  ]
  const selected = items.find((item) => item.value === value) ?? items[0]
  return (
    <Select
      items={items}
      modal={false}
      value={selected.value}
      onValueChange={(next) => {
        if (next !== null) onChange(next === 'default' ? undefined : next)
      }}
    >
      <SelectTrigger
        className="ha-effort-trigger"
        aria-label={t('chooseEffortCurrent', { effort: selected.label })}
        title={t('reasoningEffort')}
      >
        <Gauge data-icon="inline-start" aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="ha-effort-menu" side="top">
        <SelectGroup>
          <SelectLabel>{t('reasoningEffort')}</SelectLabel>
          {items.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

function ModelOptions({
  value,
  models,
  providers,
  loadModels,
  configured,
  onChange,
  onConfigure,
  unavailable,
  isDefault,
  onMakeDefault,
}: ModelPickerProps) {
  const { t } = useLocale()
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [custom, setCustom] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const searchToggle = useRef<HTMLButtonElement>(null)
  const options = useRef<HTMLUListElement>(null)
  const [catalogs, setCatalogs] = useState<Record<string, string[] | 'failed'>>({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!loadModels) return
    const controller = new AbortController()
    for (const provider of providers ?? []) {
      if (!provider.remoteCatalog) continue
      void loadModels(provider.id, controller.signal).then(
        (ids) => {
          if (!controller.signal.aborted) setCatalogs((current) => ({ ...current, [provider.id]: ids }))
        },
        () => {
          if (!controller.signal.aborted) setCatalogs((current) => ({ ...current, [provider.id]: 'failed' }))
        },
      )
    }
    return () => controller.abort()
  }, [providers, loadModels, attempt])
  const query = search.trim()
  const term = query.toLowerCase()
  const available = new Map(models.map((option) => [option.id, option]))
  const sources = providers?.filter((p) => p.remoteCatalog && loadModels) ?? []
  for (const { id: provider, name } of sources) {
    const ids = catalogs[provider]
    if (!Array.isArray(ids)) continue
    for (const nativeId of ids) {
      const id = modelReference(provider, nativeId)
      if (!available.has(id))
        available.set(id, { id, label: (providers?.length ?? 0) > 1 ? nativeId + ' · ' + name : nativeId })
    }
  }
  if (value && !available.has(value)) available.set(value, { id: value, label: value })
  const visible = [...available.values()].filter(
    ({ id, label }) => label.toLowerCase().includes(term) || id.toLowerCase().includes(term),
  )

  useEffect(() => {
    if (searching && !custom) input.current?.focus()
  }, [searching, custom])

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!term) return
      const match = visible.find(({ id, label }) => id.toLowerCase() === term || label.toLowerCase() === term)
      if (match) onChange(match.id)
      else if (visible.length === 1) onChange(visible[0].id)
      else if (visible.length === 0 && isProviderModelId(query)) setCustom(true)
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      options.current?.querySelector('button')?.focus()
    }
  }

  if (custom)
    return (
      <CustomModel
        initial={isProviderModelId(query) ? query : ''}
        providers={providers}
        selectedProvider={parseModelReference(value)?.provider}
        onBack={() => setCustom(false)}
        onChoose={(id) => {
          setCustom(false)
          onChange(id, true)
        }}
      />
    )

  return (
    <div className="ha-model-menu">
      {searching ? (
        <InputGroup className="ha-model-search">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            ref={input}
            type="search"
            aria-label={t('searchModels')}
            placeholder={t('searchModelPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={onSearchKey}
          />
        </InputGroup>
      ) : (
        <div className="ha-model-menu-head">
          <span>
            {t(
              onMakeDefault
                ? 'sessionModel'
                : isDefault !== undefined
                  ? 'newSessionModel'
                  : 'modelPickerTitle',
            )}
          </span>
          {configured && (
            <IconButton
              ref={searchToggle}
              label={t('searchModels')}
              className="ha-model-search-toggle"
              variant="ghost"
              onClick={() => setSearching(true)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown') return
                event.preventDefault()
                options.current?.querySelector('button')?.focus()
              }}
            >
              <Search size={15} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}
      {configured ? (
        <div className="ha-model-results">
          <ul ref={options} className="ha-model-options" aria-label={t('availableModels')}>
            {visible.map(({ id, label }) => (
              <li key={id}>
                <Button
                  variant="ghost"
                  className="ha-model-option"
                  title={id}
                  aria-pressed={value === id}
                  onClick={() => onChange(id)}
                  onKeyDown={(event) =>
                    moveOptionFocus(event, () => (input.current ?? searchToggle.current)?.focus())
                  }
                >
                  <span>{label}</span>
                  {value === id && <Check data-icon="inline-end" aria-hidden="true" />}
                </Button>
              </li>
            ))}
          </ul>
          {sources.map(({ id, name }) =>
            catalogs[id] === 'failed' ? (
              <div key={id} className="ha-model-message">
                <output>{t('modelCatalogFailed', { name })}</output>{' '}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setCatalogs(({ [id]: _failed, ...rest }) => rest)
                    retry(attempt + 1)
                  }}
                >
                  {t('connectionReload')}
                </Button>
              </div>
            ) : (
              !catalogs[id] && (
                <output key={id} className="ha-model-message">
                  {t('modelCatalogLoading', { name })}
                </output>
              )
            ),
          )}
          {visible.length === 0 && sources.every(({ id }) => Array.isArray(catalogs[id])) && (
            <p className="ha-model-message">{t('noModelMatches')}</p>
          )}
        </div>
      ) : (
        <p className="ha-model-message">{t('connectToChooseModel')}</p>
      )}
      {onMakeDefault && !unavailable && (
        <Button
          className="ha-model-option ha-model-extra"
          variant="ghost"
          disabled={isDefault}
          onClick={onMakeDefault}
        >
          {isDefault ? (
            <Check data-icon="inline-start" aria-hidden="true" />
          ) : (
            <Star data-icon="inline-start" aria-hidden="true" />
          )}
          <span>{t(isDefault ? 'alreadyDefaultModel' : 'makeDefaultModel')}</span>
        </Button>
      )}
      <div className="ha-model-footer">
        <Button
          className="ha-model-option ha-model-extra"
          variant="ghost"
          aria-pressed={!unavailable && value === null}
          onClick={() => onChange(null)}
        >
          <Terminal data-icon="inline-start" aria-hidden="true" /> <span>{t('localMode')}</span>
          {!unavailable && value === null && <Check data-icon="inline-end" aria-hidden="true" />}
        </Button>
        {configured ? (
          <Button className="ha-model-option ha-model-extra" variant="ghost" onClick={() => setCustom(true)}>
            <Plus data-icon="inline-start" aria-hidden="true" /> <span>{t('otherModelId')}</span>
          </Button>
        ) : onConfigure ? (
          <Button className="ha-model-option ha-model-extra" variant="ghost" onClick={onConfigure}>
            <Settings data-icon="inline-start" aria-hidden="true" /> <span>{t('openModelConnections')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function CustomModel({
  initial,
  providers = [],
  selectedProvider,
  onBack,
  onChoose,
}: {
  initial: string
  providers?: readonly PickerProvider[]
  selectedProvider?: string
  onBack: () => void
  onChoose: (model: string) => void
}) {
  const { t } = useLocale()
  // A gateway's native ID can start with the name of another configured provider.
  const [input, setInput] = useState(initial)
  const [providerId, setProviderId] = useState(selectedProvider ?? providers[0]?.id)
  const provider = providers.find(({ id }) => id === providerId)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const model = input.trim()
  const valid = isProviderModelId(model)
  const choose = () => onChoose(provider ? modelReference(provider.id, model) : model)

  useEffect(() => field.current?.focus(), [])

  return (
    <FieldGroup className="ha-model-menu ha-model-custom">
      <Button className="ha-model-extra" variant="ghost" onClick={onBack}>
        <ArrowLeft data-icon="inline-start" /> {t('backToModels')}
      </Button>
      {providers.length > 1 && (
        <Field>
          <FieldLabel htmlFor={id + '-provider'}>{t('modelProvider')}</FieldLabel>
          <Select
            items={providers.map(({ id, name }) => ({ value: id, label: name }))}
            value={providerId}
            onValueChange={(value) => value && setProviderId(value)}
            modal={false}
          >
            <SelectTrigger id={id + '-provider'}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {providers.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={id}>
          {provider ? t('providerModelId', { name: provider.name }) : t('modelId')}
        </FieldLabel>
        <Input
          ref={field}
          id={id}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (valid) choose()
          }}
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
        />
      </Field>
      <Button className="ha-model-confirm" disabled={!valid} onClick={choose}>
        {t('useModel')}
      </Button>
    </FieldGroup>
  )
}
