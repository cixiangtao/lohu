import type { ReactNode } from 'react'
import {
  modelProtocols,
  type CustomModelConnection,
  type ModelAuth,
  type ModelProtocol,
  type ModelProviderDefinition,
} from '@lohu/protocol'
import { Field, FieldDescription, FieldGroup, FieldLabel } from './components/field.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/select.js'
import { useLocale } from './locale.js'
import { Input, Textarea } from './primitives.js'

type ConnectionInfo = Pick<ModelProviderDefinition, 'name' | 'baseURL' | 'custom'> &
  Partial<Pick<ModelProviderDefinition, 'models'>>

export interface CustomModelDraft extends Omit<
  CustomModelConnection,
  'modelIds' | 'imageModelIds' | 'keyHeader'
> {
  keyHeader: string
  modelText: string
  imageModelText: string
}

export function customModelDraft(source?: ConnectionInfo): CustomModelDraft {
  const endpoint = source?.custom
  return {
    name: source?.name ?? '',
    baseURL: source?.baseURL ?? '',
    protocol: endpoint?.protocol ?? 'chat-completions',
    requestPath: endpoint?.requestPath ?? '',
    auth: endpoint?.auth ?? 'bearer',
    keyHeader: endpoint?.keyHeader ?? 'x-api-key',
    stream: endpoint?.stream ?? true,
    modelText: source?.models?.map(({ id }) => id).join('\n') ?? '',
    imageModelText: endpoint?.imageModelIds?.join('\n') ?? '',
  }
}

function parseModelIds(text: string) {
  return [
    ...new Set(
      text
        .split(/[\n,，]/u)
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ]
}

export function modelSettingsFor({
  modelText,
  imageModelText,
  protocol,
  requestPath,
  baseURL,
  keyHeader,
  ...fields
}: CustomModelDraft) {
  return {
    ...fields,
    protocol,
    baseURL: baseURL.trim().replace(/\/+$/, ''),
    requestPath: '/' + (requestPath.trim() || modelProtocols[protocol].path).replace(/^\//, ''),
    keyHeader: fields.auth === 'header' ? keyHeader.trim() : undefined,
    modelIds: parseModelIds(modelText),
    ...(protocol !== 'chat-completions' && { imageModelIds: parseModelIds(imageModelText) }),
  }
}

function Choice<Value extends string>({
  id,
  label,
  options,
  value,
  change,
  disabled,
}: {
  id: string
  label: string
  options: { value: Value; label: string }[]
  value: Value
  change: (value: Value) => void
  disabled: boolean
}) {
  return (
    <Field className="ha-settings-field">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={options}
        value={value}
        onValueChange={(next) => {
          if (next !== null) change(next)
        }}
        disabled={disabled}
        modal={false}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

const protocols = (Object.keys(modelProtocols) as ModelProtocol[]).map((value) => ({
  value,
  label: modelProtocols[value].label,
}))

export function CustomModelFields({
  id,
  draft,
  change,
  disabled,
  children,
}: {
  id: string
  draft: CustomModelDraft
  change: (patch: Partial<CustomModelDraft>) => void
  disabled: boolean
  children: ReactNode
}) {
  const { t } = useLocale()
  const settings = modelSettingsFor(draft)
  const target = settings.baseURL + settings.requestPath
  return (
    <>
      <Field className="ha-settings-field">
        <FieldLabel htmlFor={id + '-name'}>{t('providerName')}</FieldLabel>
        <Input
          id={id + '-name'}
          value={draft.name}
          maxLength={80}
          disabled={disabled}
          onChange={(e) => change({ name: e.target.value })}
        />
      </Field>
      <Choice
        id={id + '-protocol'}
        label={t('providerProtocol')}
        options={protocols}
        value={draft.protocol}
        disabled={disabled}
        change={(protocol) =>
          change({ protocol, requestPath: '', auth: modelProtocols[protocol].auth, keyHeader: 'x-api-key' })
        }
      />
      <Field className="ha-settings-field">
        <FieldLabel htmlFor={id + '-url'}>{t('providerBaseURL')}</FieldLabel>
        <Input
          id={id + '-url'}
          type="url"
          value={draft.baseURL}
          placeholder="https://api.example.com/v1"
          aria-describedby={id + '-url-help'}
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          required
          disabled={disabled}
          onChange={(e) => change({ baseURL: e.target.value })}
        />
        <FieldDescription className="ha-settings-hint ha-provider-target" id={id + '-url-help'}>
          {settings.baseURL ? t('providerTarget', { url: target }) : t('providerRootHint')}
        </FieldDescription>
      </Field>
      {children}
      <Field className="ha-settings-field">
        <FieldLabel htmlFor={id + '-models'}>{t('providerModels')}</FieldLabel>
        <Textarea
          id={id + '-models'}
          rows={2}
          value={draft.modelText}
          aria-describedby={id + '-models-help'}
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => change({ modelText: e.target.value })}
        />
        <FieldDescription className="ha-settings-hint" id={id + '-models-help'}>
          {t('providerModelsHelp')}
        </FieldDescription>
      </Field>
      <details className="ha-provider-advanced">
        <summary>{t('providerAdvanced')}</summary>
        <FieldGroup>
          {draft.protocol !== 'chat-completions' && (
            <Field className="ha-settings-field">
              <FieldLabel htmlFor={id + '-image-models'}>{t('providerImageModels')}</FieldLabel>
              <Textarea
                id={id + '-image-models'}
                rows={2}
                value={draft.imageModelText}
                spellCheck={false}
                disabled={disabled}
                onChange={(e) => change({ imageModelText: e.target.value })}
              />
            </Field>
          )}
          <Field className="ha-settings-field">
            <FieldLabel htmlFor={id + '-path'}>{t('providerPath')}</FieldLabel>
            <Input
              id={id + '-path'}
              value={draft.requestPath}
              placeholder={modelProtocols[draft.protocol].path}
              autoComplete="off"
              spellCheck={false}
              maxLength={2048}
              disabled={disabled}
              onChange={(e) => change({ requestPath: e.target.value })}
            />
          </Field>
          <Choice<ModelAuth>
            id={id + '-auth'}
            label={t('providerAuth')}
            options={[
              { value: 'bearer', label: 'Bearer Token' },
              { value: 'header', label: t('providerHeaderAuth') },
              { value: 'none', label: t('providerNoAuth') },
            ]}
            value={draft.auth}
            disabled={disabled}
            change={(auth) => change({ auth })}
          />
          {draft.auth === 'header' && (
            <Field className="ha-settings-field">
              <FieldLabel htmlFor={id + '-key-header'}>{t('providerKeyHeader')}</FieldLabel>
              <Input
                id={id + '-key-header'}
                value={draft.keyHeader}
                autoComplete="off"
                spellCheck={false}
                disabled={disabled}
                required
                maxLength={80}
                onChange={(e) => change({ keyHeader: e.target.value })}
              />
            </Field>
          )}
          <label className="ha-provider-stream">
            <input
              type="checkbox"
              checked={draft.stream}
              disabled={disabled}
              onChange={(e) => change({ stream: e.target.checked })}
            />{' '}
            {t('providerStreaming')}
          </label>
        </FieldGroup>
      </details>
    </>
  )
}
