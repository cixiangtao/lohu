import { useId, useState, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { ChatAccess, WorkPermissions } from '@lohu/protocol'
import { Field, FieldDescription, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { useLocale, workAccessLabels } from './locale.js'
import { Button, Dialog, Textarea } from './primitives.js'
import { PreferenceSelect, workAccessOptions } from './settings.js'

interface PermissionProps<T> {
  value: T
  disabled?: boolean
  detailed?: boolean
  onSave: (next: T, expected: T) => Promise<void>
}

/** Freeze both the draft and the expected value until the operator cancels or saves. */
function PermissionEditor<T>({
  value,
  title,
  label,
  disabled,
  detailed,
  elevated,
  onSave,
  children,
}: PermissionProps<T> & {
  title: string
  label: string
  elevated: boolean
  children: (draft: T, update: (value: T) => void, busy: boolean) => ReactNode
}) {
  const { t, errorText } = useLocale()
  const [edit, setEdit] = useState<{ original: T; draft: T }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function save() {
    if (!edit || busy || disabled) return
    setBusy(true)
    setError(undefined)
    try {
      await onSave(edit.draft, edit.original)
      setEdit(undefined)
    } catch (reason) {
      setError(reason)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={title}
      open={Boolean(edit)}
      onOpenChange={(open) => {
        if (busy) return
        setEdit(open ? { original: value, draft: value } : undefined)
        setError(undefined)
      }}
      trigger={
        <Button
          type="button"
          variant={elevated ? 'secondary' : 'ghost'}
          size={detailed ? 'sm' : 'icon-sm'}
          className={detailed ? 'ha-permission-summary' : undefined}
          title={label}
          aria-label={label}
          disabled={disabled}
        >
          <ShieldCheck aria-hidden="true" />
          {detailed && label}
        </Button>
      }
    >
      <div className="ha-dialog-body ha-permission-fields">
        {edit && children(edit.draft, (draft) => setEdit({ ...edit, draft }), busy)}
        {error !== undefined && <Alert>{errorText(error)}</Alert>}
        <div className="ha-extension-actions">
          <Button type="button" disabled={disabled || busy} onClick={() => void save()}>
            {t('saveExtension')}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setEdit(undefined)}>
            {t('cancelExtensionEdit')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function ChatPermissionsControl(props: PermissionProps<ChatAccess>) {
  const { t } = useLocale()
  const options = [
    { value: 'ask', label: t('computerAccessAsk') },
    { value: 'auto', label: t('chatAutoApprove') },
  ] as const
  return (
    <PermissionEditor
      {...props}
      title={t('chatPermissions')}
      label={t('chatPermissionsCurrent', {
        access: props.value === 'auto' ? options[1].label : options[0].label,
      })}
      elevated={props.value === 'auto'}
    >
      {(access, update, busy) => (
        <PreferenceSelect
          orientation="vertical"
          label={t('taskToolAccess')}
          description={t(access === 'auto' ? 'chatAutoHelp' : 'chatAskHelp')}
          value={access}
          options={options}
          onChange={update}
          disabled={busy}
        />
      )}
    </PermissionEditor>
  )
}

export function WorkPermissionsControl({ onSave, ...props }: PermissionProps<WorkPermissions>) {
  const { t } = useLocale()
  const id = useId()
  return (
    <PermissionEditor
      {...props}
      title={t('taskPermissions')}
      label={t('taskPermissionsCurrent', { access: t(workAccessLabels[props.value.access]) })}
      elevated={props.value.access !== 'ask'}
      onSave={(draft, original) =>
        onSave(
          {
            access: draft.access,
            sandbox: draft.sandbox ?? 'workspace',
            ...(draft.requireRead && { requireRead: true }),
            writableDirectories: draft.writableDirectories.map((line) => line.trim()).filter(Boolean),
          },
          original,
        )
      }
    >
      {(draft, update, busy) => (
        <>
          <label>
            <input
              type="checkbox"
              checked={!!draft.requireRead}
              disabled={busy}
              onChange={(e) => update({ ...draft, requireRead: e.target.checked })}
            />{' '}
            {t('requireRead')}
          </label>
          <PreferenceSelect
            orientation="vertical"
            label={t('taskToolAccess')}
            description={draft.access === 'full' ? t('taskFullAccessHelp') : undefined}
            value={draft.access}
            options={workAccessOptions(t)}
            onChange={(access) => update({ ...draft, access })}
            disabled={busy}
          />
          <PreferenceSelect
            orientation="vertical"
            label={t('filesystemScope')}
            value={draft.sandbox ?? 'workspace'}
            onChange={(sandbox) => update({ ...draft, sandbox })}
            disabled={busy}
            options={(['read-only', 'workspace', 'full'] as const).map((value) => ({
              value,
              label: t(`sandbox.${value}`),
            }))}
          />
          <Field>
            <FieldLabel htmlFor={id}>{t('writableDirectories')}</FieldLabel>
            <Textarea
              id={id}
              aria-describedby={id + '-help'}
              value={draft.writableDirectories.join('\n')}
              disabled={busy}
              onChange={(event) => update({ ...draft, writableDirectories: event.target.value.split('\n') })}
              rows={3}
            />
            <FieldDescription id={id + '-help'}>{t('writableDirectoriesHint')}</FieldDescription>
          </Field>
        </>
      )}
    </PermissionEditor>
  )
}
