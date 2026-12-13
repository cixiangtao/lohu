import { useEffect, useState } from 'react'
import type { ScheduleSummary } from '@lohu/protocol'
import { Alert, Button, Dialog, Input, Textarea, useLocale } from '@lohu/ui'
import { api } from './api'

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
  const [items, setItems] = useState<ScheduleSummary[]>([])
  const [frequency, setFrequency] = useState('weekly')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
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
  return (
    <Dialog title={t('schedules')} open={open} onOpenChange={onOpenChange} finalFocus={finalFocus}>
      <div className="ha-dialog-body ha-schedules">
        {error !== undefined && <Alert>{errorText(error)}</Alert>}
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            const data = new FormData(form)
            const time = data.get('time')
            const weekday = data.get('weekday')
            if (typeof time !== 'string' || (frequency === 'weekly' && typeof weekday !== 'string')) return
            const [hour, minute] = time.split(':').map(Number)
            const timing =
              frequency === 'once'
                ? { at: new Date(time).toISOString() }
                : {
                    cron: [
                      minute,
                      hour,
                      '*',
                      '*',
                      frequency === 'weekly' && typeof weekday === 'string' ? weekday : '*',
                    ].join(' '),
                  }
            if (await mutate({ model, workspaceId, timeZone: zone, prompt: data.get('prompt'), ...timing }))
              form.reset()
          }}
        >
          <label>
            {t('schedulePrompt')}
            <Textarea required name="prompt" maxLength={8000} />
          </label>
          <div className="ha-schedule-timing">
            <label>
              {t('scheduleFrequency')}
              <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
                {(['once', 'daily', 'weekly'] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(value)}
                  </option>
                ))}
              </select>
            </label>
            {frequency === 'weekly' && (
              <label>
                {t('weekday')}
                <select name="weekday" defaultValue="5">
                  {Array.from({ length: 7 }, (_, day) => (
                    <option value={day} key={day}>
                      {new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
                        Date.UTC(2024, 0, 7 + day),
                      )}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {zone}
              <Input
                key={frequency === 'once' ? 'datetime' : 'time'}
                name="time"
                type={frequency === 'once' ? 'datetime-local' : 'time'}
                required
                defaultValue={frequency === 'once' ? undefined : '17:00'}
              />
            </label>
          </div>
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
                            onOpenChange(false)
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
      </div>
    </Dialog>
  )
}
