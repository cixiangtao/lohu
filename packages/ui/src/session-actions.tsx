import { useLayoutEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  Ellipsis,
  ListFilter,
  Pencil,
  Pin,
  PinOff,
} from 'lucide-react'
import { validDisplayName, type SessionAction, type SessionSummary } from '@lohu/protocol'
import { useLocale } from './locale.js'
import { Button, Input, Popover } from './primitives.js'

export interface SessionView {
  flat: boolean
  manual: boolean
  setFlat: (flat: boolean) => void
  setManual: (manual: boolean) => void
  move: (source: string, target: string, after: boolean) => void
}

export function ViewOptions({ view }: { view: SessionView }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const label = t('sessionView')
  return (
    <Popover
      label={label}
      open={open}
      onOpenChange={setOpen}
      className="ha-action-menu"
      trigger={
        <Button size="icon-sm" variant="ghost" aria-label={label} title={label}>
          <ListFilter />
        </Button>
      }
    >
      <div className="ha-directory-actions ha-view-options">
        <Button variant="ghost" aria-pressed={!view.flat} onClick={() => view.setFlat(false)}>
          {t('groupedSessions')}
          {!view.flat && <Check />}
        </Button>
        <Button variant="ghost" aria-pressed={view.flat} onClick={() => view.setFlat(true)}>
          {t('flatSessions')}
          {view.flat && <Check />}
        </Button>
        <hr />
        <Button variant="ghost" aria-pressed={!view.manual} onClick={() => view.setManual(false)}>
          {t('sortByRecent')}
          {!view.manual && <Check />}
        </Button>
        <Button variant="ghost" aria-pressed={view.manual} onClick={() => view.setManual(true)}>
          {t('manualOrder')}
          {view.manual && <Check />}
        </Button>
      </div>
    </Popover>
  )
}

export function RenameForm({
  name,
  label,
  pending,
  save,
  cancel,
}: {
  name: string
  label: string
  pending: boolean
  save: (value: string) => void
  cancel: () => void
}) {
  const { t } = useLocale()
  const [value, setValue] = useState(name.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' '))
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const valid = validDisplayName(value)
  return (
    <form
      className="ha-rename-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid && !pending) save(value.trim())
      }}
    >
      <label>
        {label}
        <Input
          ref={input}
          value={value}
          aria-invalid={!valid}
          disabled={pending}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {!valid && <small role="alert">{t('nameLength')}</small>}
      <div>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={cancel}>
          {t('cancelExtensionEdit')}
        </Button>
        <Button type="submit" size="sm" disabled={!valid || pending}>
          {t('saveExtension')}
        </Button>
      </div>
    </form>
  )
}

export function SessionActions({
  item,
  onOrganize,
  moveUp,
  moveDown,
}: {
  item: SessionSummary
  onOrganize: (id: string, change: SessionAction) => Promise<void>
  moveUp?: () => void
  moveDown?: () => void
}) {
  const { t, errorText } = useLocale()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  function toggle(next: boolean) {
    setOpen(next)
    setRenaming(false)
    setError(undefined)
  }
  async function apply(change: SessionAction) {
    if (pending) return
    setPending(true)
    setError(undefined)
    try {
      await onOrganize(item.id, change)
      toggle(false)
    } catch (error) {
      setError(error)
    } finally {
      setPending(false)
    }
  }
  const label = t('sessionActions')
  return (
    <Popover
      open={open}
      className={renaming ? 'ha-name-editor' : 'ha-action-menu'}
      label={label}
      onOpenChange={(next) => !pending && toggle(next)}
      trigger={
        <Button size="icon-sm" variant="ghost" className="ha-row-more" aria-label={label} title={label}>
          <Ellipsis />
        </Button>
      }
    >
      <div className="ha-directory-actions">
        {renaming ? (
          <RenameForm
            name={item.title}
            label={t('sessionTitle')}
            pending={pending}
            save={(title) => void apply({ action: 'rename', title })}
            cancel={() => toggle(false)}
          />
        ) : (
          <>
            <Button variant="ghost" disabled={pending} onClick={() => setRenaming(true)}>
              <Pencil />
              {t('renameEntry')}
            </Button>
            {!item.archived && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => void apply({ action: item.pinned ? 'unpin' : 'pin' })}
              >
                {item.pinned ? <PinOff /> : <Pin />}
                {t(item.pinned ? 'unpinSession' : 'pinSession')}
              </Button>
            )}
            {(moveUp || moveDown) && (
              <>
                <Button
                  variant="ghost"
                  disabled={pending || !moveUp}
                  onClick={() => {
                    moveUp?.()
                    toggle(false)
                  }}
                >
                  <ArrowUp />
                  {t('moveUp')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={pending || !moveDown}
                  onClick={() => {
                    moveDown?.()
                    toggle(false)
                  }}
                >
                  <ArrowDown />
                  {t('moveDown')}
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => void apply({ action: item.archived ? 'restore' : 'archive' })}
            >
              {item.archived ? <ArchiveRestore /> : <Archive />}
              {t(item.archived ? 'restoreSession' : 'archiveSession')}
            </Button>
          </>
        )}
        {error !== undefined && <p role="alert">{errorText(error)}</p>}
      </div>
    </Popover>
  )
}
