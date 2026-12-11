import { useState } from 'react'
import { currentGoal, type GoalAction, type Run, type WorkGoal } from '@lohu/protocol'
import { Button, Textarea } from './primitives.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'

type Update = (expected: string | null, change: GoalAction) => Promise<void>

function GoalForm({
  goal,
  busy,
  save,
}: {
  goal?: WorkGoal
  busy: boolean
  save: (change: GoalAction) => void
}) {
  const { t } = useLocale()
  const [objective, setObjective] = useState(goal?.objective ?? '')
  const [limit, setLimit] = useState(goal?.maxRounds ?? 8)
  const [recover, setRecover] = useState(goal?.autoResume ?? false)
  return (
    <form
      className="ha-goal-form"
      onSubmit={(e) => {
        e.preventDefault()
        save({ action: 'save', settings: { objective, maxRounds: limit, autoResume: recover } })
      }}
    >
      <label>
        {t('goalObjective')}
        <Textarea
          required
          maxLength={8000}
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
        />
      </label>
      <label>
        {t('goalLimit')}{' '}
        <input
          type="number"
          min={1}
          max={100}
          required
          value={limit || ''}
          onChange={(e) => setLimit(e.target.valueAsNumber)}
        />
      </label>
      <label>
        <input type="checkbox" checked={recover} onChange={(e) => setRecover(e.target.checked)} />{' '}
        {t('goalAutoResume')}
      </label>
      <Button size="sm" type="submit" disabled={busy || !objective.trim()}>
        {t(goal ? 'goalEdit' : 'goalStart')}
      </Button>
    </form>
  )
}

export function WorkGoalPanel({ runs, update }: { runs: readonly Run[]; update: Update }) {
  const { t, errorText } = useLocale()
  const goal = currentGoal(runs)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function change(action: GoalAction) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await update(goal?.revision ?? null, action)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ha-work-goal">
      {goal && (
        <>
          <h2>
            {t('workGoal')} · {t(`goal.${goal.status}`)}
          </h2>
          <p>{goal.objective}</p>
          <p>
            {t('goalProgress', {
              used: Math.max(0, runs.length - goal.firstRound + 1),
              limit: goal.maxRounds,
            })}
            {goal.reason && ' · ' + goal.reason}
          </p>
          <div className="ha-extension-actions">
            {goal.status !== 'completed' && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void change({ action: goal.status === 'active' ? 'pause' : 'resume' })}
                >
                  {t(goal.status === 'active' ? 'goalPause' : 'goalResume')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void change({ action: 'complete' })}
                >
                  {t('goalComplete')}
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void change({ action: 'clear' })}
            >
              {t('goalClear')}
            </Button>
          </div>
        </>
      )}
      <details key={goal?.revision ?? 'new'}>
        <summary>{t(goal ? 'goalEdit' : 'workGoal')}</summary>
        <GoalForm goal={goal} busy={busy} save={(action) => void change(action)} />
      </details>
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
    </section>
  )
}
