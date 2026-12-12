import { useLocale } from './locale.js'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Folder, FolderOpen } from 'lucide-react'
import type { Workspace } from '@lohu/protocol'
import { Alert } from './layout.js'
import { Button, Popover } from './primitives.js'
import { WorkspaceActions, type WorkspaceChangeHandler } from './session-actions.js'

/** Chooses the directory for a new conversation or Work task and registers local directories. */
export function WorkspacePicker({
  defaultId,
  value,
  workspaces,
  managedDefault,
  disabled,
  onChange,
  onPick,
  onWorkspaceChange,
}: {
  defaultId: string
  value: string
  workspaces: Workspace[]
  managedDefault?: boolean
  disabled?: boolean
  onChange: (id: string) => void
  onPick: (signal: AbortSignal) => Promise<boolean>
  onWorkspaceChange?: WorkspaceChangeHandler
}) {
  const { t, errorText } = useLocale()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  const request = useRef<AbortController>(null)
  const current = workspaces.find(({ id }) => id === value)
  const label = value === defaultId ? t('defaultWorkspace') : (current?.name ?? t('chooseWorkspace'))
  const options = workspaces.toSorted((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId))
  const projects = options.filter(({ id, parentId }) => id !== defaultId && !parentId)

  useEffect(() => () => request.current?.abort(), [])

  function close() {
    setOpen(false)
    setError(undefined)
  }

  async function pick() {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError(undefined)
    try {
      const selected = await onPick(controller.signal)
      if (selected && !controller.signal.aborted) close()
    } catch (error) {
      if (!controller.signal.aborted) setError(error)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return (
    <Popover
      label={t('chooseWorkspace')}
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next) setOpen(true)
        else if (!pending) close()
      }}
      trigger={
        <Button
          className="ha-workspace-trigger"
          variant="ghost"
          aria-label={t('chooseWorkspaceCurrent', { label })}
          title={current?.directory}
          disabled={disabled}
        >
          <Folder data-icon="inline-start" />
          <span>{label}</span>
          <ChevronDown data-icon="inline-end" />
        </Button>
      }
    >
      <div className="ha-workspace-menu">
        <ul className="ha-workspace-options" aria-label={t('availableWorkspaces')}>
          {options.map((workspace) => {
            const { id, name, directory } = workspace
            return (
              <li key={id}>
                <Button
                  variant="ghost"
                  className="ha-workspace-option"
                  aria-pressed={id === value}
                  disabled={pending}
                  title={directory}
                  onClick={() => {
                    onChange(id)
                    close()
                  }}
                >
                  <span>
                    <strong>{id === defaultId ? t('defaultWorkspace') : name}</strong>
                    <small>
                      {managedDefault && id === defaultId ? t('managedWorkspaceHint') : directory}
                    </small>
                  </span>
                  {id === value && <Check data-icon="inline-end" />}
                </Button>
                {onWorkspaceChange && id !== defaultId && !workspace.parentId && !pending && (
                  <WorkspaceActions workspace={workspace} siblings={projects} onChange={onWorkspaceChange} />
                )}
              </li>
            )
          })}
        </ul>
        <div className="ha-workspace-add">
          {error !== undefined && <Alert>{errorText(error, t('workspacePickFailed'))}</Alert>}
          <Button
            className="ha-workspace-add-trigger"
            variant="ghost"
            disabled={pending}
            onClick={() => void pick()}
          >
            <FolderOpen data-icon="inline-start" />
            {t('chooseFolder')}
          </Button>
          {pending && <output className="ha-workspace-pending">{t('waitingForFolder')}</output>}
        </div>
      </div>
    </Popover>
  )
}
