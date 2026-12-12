import { useEffect, useId, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, GripVertical } from 'lucide-react'
import { orderModels, type ModelPreset } from '@lohu/protocol'
import { useListDrag } from './hooks/use-list-drag.js'
import { useLocale } from './locale.js'
import { Button, IconButton } from './primitives.js'

/** Reorder only this connection's draft. Saving the connection commits the changes. */
export function ModelOrder({
  provider,
  name,
  models,
  load,
  order,
  onChange,
  disabled,
}: {
  provider: string
  name: string
  models: readonly ModelPreset[]
  load?: (provider: string, signal: AbortSignal) => Promise<string[]>
  order?: string[]
  onChange: (ids: string[]) => void
  disabled: boolean
}) {
  const { t } = useLocale()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [remote, setRemote] = useState<ModelPreset[] | 'error'>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!open || !load) return
    const controller = new AbortController()
    void load(provider, controller.signal).then(
      (ids) => {
        if (!controller.signal.aborted) setRemote(ids.map((id) => ({ id, label: id })))
      },
      () => {
        if (!controller.signal.aborted) setRemote('error')
      },
    )
    return () => controller.abort()
  }, [load, provider, open, attempt])
  const items = orderModels(load ? (Array.isArray(remote) ? remote : []) : models, order, (model) => model.id)
  function move(source: string, target: string, after: boolean) {
    const ids = items.map((item) => item.id).filter((id) => id !== source)
    const index = ids.indexOf(target)
    if (disabled || index < 0 || ids.length === items.length) return
    ids.splice(index + Number(after), 0, source)
    onChange(ids)
  }
  const drag = useListDrag(disabled ? undefined : move)
  if (!load && models.length < 2) return null
  return (
    <div className="ha-order-editor">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => {
          setRemote(undefined)
          setOpen(!open)
        }}
      >
        {t('editModelOrder')} <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </Button>
      <div id={id} hidden={!open}>
        {open &&
          (load && remote === 'error' ? (
            <div className="ha-settings-hint" role="alert">
              {t('modelCatalogFailed', { name })}
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRemote(undefined)
                  retry(attempt + 1)
                }}
              >
                {t('connectionReload')}
              </Button>
            </div>
          ) : load && !remote ? (
            <output className="ha-settings-hint">{t('modelCatalogLoading', { name })}</output>
          ) : items.length < 2 ? (
            <p className="ha-settings-hint">{t('noModelsToSort')}</p>
          ) : (
            <ul className="ha-model-order" aria-label={t('modelOrder', { name })}>
              {items.map(({ id, label }, index) => (
                <li key={id} {...drag(id, provider, items)}>
                  <GripVertical aria-hidden="true" size={15} />
                  <span title={id}>{label}</span>
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={t('moveModelUp', { name: label })}
                    disabled={disabled || index === 0}
                    onClick={() => move(id, items[index - 1].id, false)}
                  >
                    <ArrowUp />
                  </IconButton>
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={t('moveModelDown', { name: label })}
                    disabled={disabled || index === items.length - 1}
                    onClick={() => move(id, items[index + 1].id, true)}
                  >
                    <ArrowDown />
                  </IconButton>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </div>
  )
}
