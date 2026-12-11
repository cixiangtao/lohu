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
  function describeTarget(): [string, string] {
    switch (target.kind) {
      case 'patch':
        return [
          t('approvalPatch'),
          target.files
            .map(
              (f) =>
                t(
                  f.operation === 'delete'
                    ? 'approvalDeleteFile'
                    : f.operation === 'create'
                      ? 'approvalCreateFile'
                      : 'approvalEditFile',
                ) +
                ' ' +
                f.path,
            )
            .join('\n'),
        ]
      case 'file':
        return [t(target.operation === 'create' ? 'approvalCreateFile' : 'approvalEditFile'), target.path]
      case 'schedule':
        return [t('approvalSchedule'), target.details]
      case 'command':
        return [t('approvalCommand'), target.directory + ' · ' + target.command]
      case 'computer':
        return [t('approvalComputerUse'), target.tool]
      case 'mcp':
        return [t('approvalCallMcp'), target.server + ' / ' + target.tool]
      case 'proxy':
        return [t('approvalProxy'), target.url]
    }
  }
  const [operation, destination] = describeTarget()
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
      {approval.canAlwaysAllow && (
        <p id={title + '-desktop-access'}>
          {t(approval.alwaysScope === 'session' ? 'approvalSessionDesktopHelp' : 'approvalAlwaysHelp')}
        </p>
      )}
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
