import { useEffect, useId, useMemo, useState } from 'react'
import type { ScheduleSummary } from '@lohu/protocol'
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
  useLocale,
} from '@lohu/ui'
import { api } from './api'

const frequencies = ['once', 'daily', 'weekly'] as const
const defaultWeekday = '5' // Friday

/** Creates schedules with the selected workspace and opens their resulting Work conversations. */
export function Schedules({
  open,
  onOpenChange,
  finalFocus,
  model,
  workspaceId,
  onOpenTask,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  finalFocus: () => HTMLElement | null
  model: string | null
  workspaceId?: string
  onOpenTask: (id: string) => void
}) {
  const { t, locale, errorText } = useLocale()
  const id = useId()
  const [items, setItems] = useState<ScheduleSummary[]>([])
  const [frequency, setFrequency] = useState<(typeof frequencies)[number]>('weekly')
  const [weekday, setWeekday] = useState(defaultWeekday)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const weekdays = useMemo(() => {
    // Start on a Sunday in UTC so localized labels always match cron's 0–6 numbering.
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
    return Array.from({ length: 7 }, (_, day) => ({
      value: String(day),
      label: formatter.format(Date.UTC(2024, 0, 7 + day)),
    }))
  }, [locale])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let reading = false
    const refresh = async () => {
      if (reading) return
      reading = true
      try {
        const rows = await api<ScheduleSummary[]>('schedules', undefined, controller.signal)
        if (!controller.signal.aborted) setItems(rows)
      } catch (e) {
        if (!controller.signal.aborted) setError(e)
      } finally {
        reading = false
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [open])
  async function mutate(input: unknown) {
    if (busy) return false
    setBusy(true)
    setError(undefined)
    try {
      await api('schedules', input)
      setItems(await api<ScheduleSummary[]>('schedules'))
      return true
    } catch (e) {
      setError(e)
      return false
    } finally {
      setBusy(false)
    }
  }
  function format(time: number, timeZone: string) {
    return new Date(time).toLocaleString(locale, { timeZone })
  }
  function changeOpen(next: boolean) {
    if (!next) setWeekday(defaultWeekday)
    onOpenChange(next)
  }
  return (
    <Dialog title={t('schedules')} open={open} onOpenChange={changeOpen} finalFocus={finalFocus}>
      <DialogBody className="ha-schedules">
        {error !== undefined && <Alert>{errorText(error)}</Alert>}
        <form
          onReset={() => setWeekday(defaultWeekday)}
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            const data = new FormData(form)
            const time = data.get('time')
            if (typeof time !== 'string') return
            const [hour, minute] = time.split(':').map(Number)
            const timing =
              frequency === 'once'
                ? { at: new Date(time).toISOString() }
                : {
                    cron: [minute, hour, '*', '*', frequency === 'weekly' ? weekday : '*'].join(' '),
                  }
            if (await mutate({ model, workspaceId, timeZone: zone, prompt: data.get('prompt'), ...timing }))
              form.reset()
          }}
        >
          <Field>
            <FieldLabel htmlFor={id + '-prompt'}>{t('schedulePrompt')}</FieldLabel>
            <Textarea id={id + '-prompt'} required name="prompt" maxLength={8000} />
          </Field>
          <FieldGroup className="ha-schedule-timing">
            <Field>
              <FieldLabel htmlFor={id + '-frequency'}>{t('scheduleFrequency')}</FieldLabel>
              <OptionSelect
                id={id + '-frequency'}
                items={frequencies.map((value) => ({ value, label: t(value) }))}
                value={frequency}
                onValueChange={(next) => {
                  setFrequency(next)
                  setWeekday(defaultWeekday)
                }}
              />
            </Field>
            {frequency === 'weekly' && (
              <Field>
                <FieldLabel htmlFor={id + '-weekday'}>{t('weekday')}</FieldLabel>
                <OptionSelect
                  id={id + '-weekday'}
                  items={weekdays}
                  value={weekday}
                  onValueChange={setWeekday}
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={id + '-time'}>{zone}</FieldLabel>
              <Input
                id={id + '-time'}
                key={frequency === 'once' ? 'datetime' : 'time'}
                name="time"
                type={frequency === 'once' ? 'datetime-local' : 'time'}
                required
                defaultValue={frequency === 'once' ? undefined : '17:00'}
              />
            </Field>
          </FieldGroup>
          <Button type="submit" disabled={!model || busy}>
            {t('createSchedule')}
          </Button>
          {!model && <small>{t('scheduleNeedsModel')}</small>}
        </form>
        {items.map((item) => (
          <section key={item.id}>
            <strong>{item.prompt}</strong>
            <p>
              {item.nextAt !== null
                ? t('nextSchedule') + ' ' + format(item.nextAt, item.timeZone) + ' · ' + item.timeZone
                : item.at !== null && item.history.length
                  ? t('scheduleEnded')
                  : t('schedulePaused')}
            </p>
            <div className="ha-extension-actions">
              {(item.cron || !item.history.length) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void mutate({ id: item.id, action: item.enabled ? 'pause' : 'resume' })}
                >
                  {t(item.enabled ? 'pauseSchedule' : 'resumeSchedule')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void mutate({ id: item.id, action: 'delete' })}
              >
                {t('deleteSchedule')}
              </Button>
            </div>
            {item.history.length > 0 && (
              <details>
                <summary>{t('scheduleHistory')}</summary>
                <ul>
                  {item.history.map((entry) => (
                    <li key={entry.due}>
                      {format(entry.due, item.timeZone)} ·{' '}
                      {entry.status === 'pending' ? t('schedulePending') : t(entry.status)} {entry.error}
                      {entry.taskId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            changeOpen(false)
                            onOpenTask(entry.taskId!)
                          }}
                        >
                          {t('openScheduledWork')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        ))}
      </DialogBody>
    </Dialog>
  )
}
