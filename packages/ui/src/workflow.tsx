import { useState } from 'react'
import { workBoard, type Run, type WorkDecision, type WorkPlan, type WorkQuestion } from '@lohu/protocol'
import { Button, Textarea } from './primitives.js'
import { useLocale } from './locale.js'
import { Alert } from './layout.js'

type Reply = (id: string, decision: WorkDecision) => Promise<void>

function Review({ item, reply }: { item: WorkQuestion | WorkPlan; reply: Reply }) {
  const { t, errorText } = useLocale()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function submit(action: WorkDecision['action']) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await reply(item.id, { action, text: text.trim() || undefined })
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const question = item.kind === 'question'
  const editable = item.status === 'waiting' || item.status === 'expired' || item.status === 'review'
  return (
    <section className="ha-work-review">
      {question ? (
        <h3>{item.prompt}</h3>
      ) : (
        <>
          <h3>
            {t('planVersion', { version: item.version })} · {t(`flow.${item.status}`)}
          </h3>
          <ol>
            {item.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </>
      )}
      {question && item.status === 'expired' && <p>{t('questionExpired')}</p>}
      {editable ? (
        <>
          {question && item.options.length > 0 && (
            <div className="ha-extension-actions">
              {item.options.map((option, i) => (
                <Button
                  key={i}
                  size="sm"
                  variant="outline"
                  aria-pressed={text === option}
                  disabled={busy}
                  onClick={() => setText(option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          )}
          <Textarea
            aria-label={t(question ? 'questionAnswer' : 'planFeedback')}
            placeholder={t(question ? 'questionAnswer' : 'planFeedback')}
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            rows={2}
          />
          <div className="ha-extension-actions">
            <Button
              size="sm"
              disabled={busy || (question && !text.trim())}
              onClick={() => void submit(question ? 'answer' : 'approve')}
            >
              {t(question ? 'sendAnswer' : 'approvePlan')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || (!question && !text.trim())}
              onClick={() => void submit(question ? 'skip' : 'revise')}
            >
              {t(question ? 'skipQuestion' : 'revisePlan')}
            </Button>
          </div>
        </>
      ) : (
        <p>
          {question
            ? (item.answer ?? t(item.status === 'closed' ? 'flow.closed' : 'questionSkipped'))
            : item.feedback}
        </p>
      )}
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
    </section>
  )
}

/** Shows the approved version, pending decisions and the last saved progress list. */
export function WorkFlowPanel({ runs, reply }: { runs: readonly Run[]; reply: Reply }) {
  const { t } = useLocale()
  const board = workBoard(runs)
  return (
    <>
      {board.planning && <p>{t('planningMode')}</p>}
      {board.questions.map((q) => (
        <Review key={q.id} item={q} reply={reply} />
      ))}
      {board.plans.map((plan) => (
        <Review key={plan.id} item={plan} reply={reply} />
      ))}
      {board.items.length > 0 && (
        <section>
          <h2>{t('taskProgress')}</h2>
          <ol className="ha-work-steps">
            {board.items.map((step, i) => (
              <li key={i}>
                <span>{step.text}</span>
                <small>{t(`flow.${step.status}`)}</small>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  )
}
