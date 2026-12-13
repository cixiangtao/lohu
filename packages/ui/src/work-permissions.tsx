import { useId, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { FileSandbox, WorkPermissions } from '@lohu/protocol'
import { Field, FieldDescription, FieldLabel } from './components/field.js'
import { Alert } from './layout.js'
import { useLocale, workAccessLabels } from './locale.js'
import { Button, Dialog, Textarea } from './primitives.js'
import { PreferenceSelect, workAccessOptions } from './settings.js'

/** Edits an isolated copy until the operator saves the task's grant. */
export function WorkPermissionsControl({
  value,
  disabled,
  onSave,
}: {
  value: WorkPermissions
  disabled?: boolean
  onSave: (next: WorkPermissions, expected: WorkPermissions) => Promise<void>
}) {
  const { t, errorText } = useLocale()
  const id = useId()
  const [original, setOriginal] = useState<WorkPermissions>()
  const [access, setAccess] = useState(value.access)
  const [sandbox, setSandbox] = useState<FileSandbox>(value.sandbox ?? 'workspace')
  const [paths, setPaths] = useState('')
  const [requireRead, setRequireRead] = useState(!!value.requireRead)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const label = t('taskPermissionsCurrent', { access: t(workAccessLabels[value.access]) })
  async function save() {
    if (!original || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await onSave(
        {
          access,
          sandbox,
          ...(requireRead && { requireRead: true }),
          writableDirectories: paths
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
        },
        original,
      )
      setOriginal(undefined)
    } catch (reason) {
      setError(reason)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={t('taskPermissions')}
      open={Boolean(original)}
      onOpenChange={(open) => {
        if (busy) return
        setOriginal(open ? value : undefined)
        setAccess(value.access)
        setRequireRead(!!value.requireRead)
        setSandbox(value.sandbox ?? 'workspace')
        setPaths(value.writableDirectories.join('\n'))
        setError(undefined)
      }}
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={label}
          aria-label={label}
          disabled={disabled}
        >
          <ShieldCheck aria-hidden="true" />
        </Button>
      }
    >
      <div className="ha-dialog-body ha-permission-fields">
        <label>
          <input
            type="checkbox"
            checked={requireRead}
            disabled={busy}
            onChange={(e) => setRequireRead(e.target.checked)}
          />{' '}
          {t('requireRead')}
        </label>
        <PreferenceSelect
          orientation="vertical"
          label={t('taskToolAccess')}
          description={access === 'full' ? t('taskFullAccessHelp') : undefined}
          value={access}
          options={workAccessOptions(t)}
          onChange={setAccess}
          disabled={busy}
        />
        <PreferenceSelect
          orientation="vertical"
          label={t('filesystemScope')}
          value={sandbox}
          onChange={setSandbox}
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
            value={paths}
            disabled={busy}
            onChange={(event) => setPaths(event.target.value)}
            rows={3}
          />
          <FieldDescription id={id + '-help'}>{t('writableDirectoriesHint')}</FieldDescription>
        </Field>
        {error !== undefined && <Alert>{errorText(error)}</Alert>}
        <div className="ha-extension-actions">
          <Button type="button" disabled={busy} onClick={() => void save()}>
            {t('saveExtension')}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOriginal(undefined)}>
            {t('cancelExtensionEdit')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
