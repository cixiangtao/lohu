import { useLayoutEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  Ellipsis,
  FolderMinus,
  ListFilter,
  Pencil,
  Pin,
  PinOff,
} from 'lucide-react'
import {
  validDisplayName,
  type SessionAction,
  type SessionSummary,
  type Workspace,
  type WorkspaceAction,
} from '@lohu/protocol'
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

function RenameForm({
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
        event.stopPropagation()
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

export type WorkspaceChangeHandler = (id: string, change: WorkspaceAction) => Promise<void>

export function WorkspaceActions({
  workspace,
  siblings,
  onChange,
}: {
  workspace: Workspace
  siblings: Workspace[]
  onChange: WorkspaceChangeHandler
}) {
  const index = siblings.findIndex((item) => item.id === workspace.id)
  function move(target: Workspace, after: boolean) {
    return onChange(workspace.id, { action: 'move', target: target.id, after })
  }
  return (
    <DirectoryActions
      workspace={workspace}
      onWorkspaceChange={onChange}
      moveUp={index > 0 ? () => move(siblings[index - 1], false) : undefined}
      moveDown={index >= 0 && index + 1 < siblings.length ? () => move(siblings[index + 1], true) : undefined}
    />
  )
}

type DirectoryActionProps =
  | { item: SessionSummary; onOrganize: (id: string, change: SessionAction) => Promise<void> }
  | { workspace: Workspace; onWorkspaceChange: WorkspaceChangeHandler }

export function DirectoryActions(
  props: DirectoryActionProps & {
    moveUp?: () => void | Promise<void>
    moveDown?: () => void | Promise<void>
  },
) {
  const { moveUp, moveDown } = props
  const { t, errorText } = useLocale()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<'actions' | 'rename' | 'remove'>('actions')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  function toggle(next: boolean) {
    setOpen(next)
    setPanel('actions')
    setError(undefined)
  }
  async function apply(action: () => void | Promise<void>) {
    if (pending) return
    setPending(true)
    setError(undefined)
    try {
      await action()
      toggle(false)
    } catch (error) {
      setError(error)
    } finally {
      setPending(false)
    }
  }
  const label = t('item' in props ? 'sessionActions' : 'workspaceActions')
  function rename(value: string) {
    return 'item' in props
      ? props.onOrganize(props.item.id, { action: 'rename', title: value })
      : props.onWorkspaceChange(props.workspace.id, { action: 'rename', name: value })
  }
  return (
    <Popover
      open={open}
      className={panel === 'actions' ? 'ha-action-menu' : undefined}
      label={label}
      onOpenChange={(next) => !pending && toggle(next)}
      trigger={
        <Button
          size="icon-sm"
          variant="ghost"
          className="ha-row-more"
          aria-label={label}
          aria-description={'item' in props ? props.item.title : props.workspace.name}
          title={label}
        >
          <Ellipsis />
        </Button>
      }
    >
      <div className="ha-directory-actions">
        {panel === 'rename' ? (
          <RenameForm
            name={'item' in props ? props.item.title : props.workspace.name}
            label={t('item' in props ? 'sessionTitle' : 'workspaceLabel')}
            pending={pending}
            save={(title) => void apply(() => rename(title))}
            cancel={() => toggle(false)}
          />
        ) : panel === 'remove' && 'workspace' in props ? (
          <div className="ha-remove-project">
            <p>{t('removeWorkspaceConfirm', { name: props.workspace.name })}</p>
            <small>{props.workspace.directory}</small>
            <div>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggle(false)}>
                {t('cancelExtensionEdit')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void apply(() => props.onWorkspaceChange(props.workspace.id, { action: 'remove' }))
                }
              >
                {t('removeWorkspace')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button variant="ghost" disabled={pending} onClick={() => setPanel('rename')}>
              <Pencil />
              {t('renameEntry')}
            </Button>
            {'item' in props && !props.item.archived && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  void apply(() =>
                    props.onOrganize(props.item.id, { action: props.item.pinned ? 'unpin' : 'pin' }),
                  )
                }
              >
                {props.item.pinned ? <PinOff /> : <Pin />}
                {t(props.item.pinned ? 'unpinSession' : 'pinSession')}
              </Button>
            )}
            {(moveUp || moveDown) && (
              <>
                <Button
                  variant="ghost"
                  disabled={pending || !moveUp}
                  onClick={() => moveUp && void apply(moveUp)}
                >
                  <ArrowUp />
                  {t('moveUp')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={pending || !moveDown}
                  onClick={() => moveDown && void apply(moveDown)}
                >
                  <ArrowDown />
                  {t('moveDown')}
                </Button>
              </>
            )}
            {'item' in props ? (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  void apply(() =>
                    props.onOrganize(props.item.id, { action: props.item.archived ? 'restore' : 'archive' }),
                  )
                }
              >
                {props.item.archived ? <ArchiveRestore /> : <Archive />}
                {t(props.item.archived ? 'restoreSession' : 'archiveSession')}
              </Button>
            ) : (
              <Button variant="ghost" disabled={pending} onClick={() => setPanel('remove')}>
                <FolderMinus />
                {t('removeWorkspace')}
              </Button>
            )}
          </>
        )}
        {error !== undefined && <p role="alert">{errorText(error)}</p>}
      </div>
    </Popover>
  )
}
