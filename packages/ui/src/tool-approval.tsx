import { useId, useState } from 'react'
import type { ToolApproval, ToolRequest } from '@lohu/protocol'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible.js'
import { ChevronDown } from 'lucide-react'
import { useLocale } from './locale.js'
import { Button } from './primitives.js'

/** Displays a pending tool call and its available operator decisions. */
export function ToolApprovalCard({
  approval,
  call,
  decide,
}: {
  approval: ToolApproval
  call?: ToolRequest
  decide: (allow: boolean, always?: boolean) => Promise<void>
}) {
  const { t, errorText } = useLocale()
  const title = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const { target } = approval
  const operation =
    target.kind === 'file'
      ? t(target.operation === 'create' ? 'approvalCreateFile' : 'approvalEditFile')
      : target.kind === 'schedule'
        ? t('approvalSchedule')
        : target.kind === 'command'
          ? t('approvalCommand')
          : t(target.kind === 'computer' ? 'approvalComputerUse' : 'approvalCallMcp')
  const destination =
    target.kind === 'file'
      ? target.path
      : target.kind === 'computer'
        ? target.tool
        : target.kind === 'schedule'
          ? target.details
          : target.kind === 'command'
            ? target.directory + ' · ' + target.command
            : `${target.server} / ${target.tool}`
  async function submit(allow: boolean, always?: boolean) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await decide(allow, always)
    } catch (failure) {
      setError(failure)
      setBusy(false)
    }
  }
  let args = call?.args
  if (args) {
    try {
      args = JSON.stringify(JSON.parse(args), null, 2)
    } catch {
      /* Preserve literal arguments. */
    }
  }
  return (
    <section className="ha-tool-approval" aria-labelledby={title}>
      <h3 id={title}>{t('approvalHeading')}</h3>
      <p>
        {operation} <code>{destination}</code>
      </p>
      {args && (
        <Collapsible>
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
            <ChevronDown data-icon="inline-start" aria-hidden="true" />
            {t('toolArguments')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre>{args}</pre>
          </CollapsibleContent>
        </Collapsible>
      )}
      {error !== undefined && (
        <p role="alert" className="ha-failure">
          {errorText(error)}
        </p>
      )}
      {approval.canAlwaysAllow && <p id={title + '-desktop-access'}>{t('approvalAlwaysHelp')}</p>}
      <div className="ha-extension-actions">
        <Button size="sm" disabled={busy} onClick={() => void submit(true)}>
          {t('approvalAllowOnce')}
        </Button>
        {approval.canAlwaysAllow && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-describedby={title + '-desktop-access'}
            onClick={() => void submit(true, true)}
          >
            {t('approvalAllowAlways')}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit(false)}>
          {t('approvalDecline')}
        </Button>
      </div>
    </section>
  )
}
