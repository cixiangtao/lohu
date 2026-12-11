import { useLocale } from './locale.js'
import type { AgentEvent } from '@lohu/protocol'

export function RoundChanges({ review }: { review: Extract<AgentEvent, { kind: 'workspace-changes' }> }) {
  const { t } = useLocale()
  if (!review.unavailable && !review.changes.length)
    return <p className="ha-round-changes">{t('roundUnchanged')}</p>
  return (
    <details className="ha-round-changes">
      <summary>
        {review.unavailable ? t('reviewUnavailable') : t('roundFiles', { count: review.changes.length })}
      </summary>
      {review.unavailable ? (
        <p>{t('reviewIncomplete')}</p>
      ) : (
        review.changes.map((change) => (
          <details key={change.path}>
            <summary>
              <span>{t(`change.${change.status}`)}</span> <code>{change.path}</code>
              {change.preexisting && <small>{t('preexistingFile')}</small>}
            </summary>
            {change.mode && <p>{change.mode}</p>}
            {change.patch ? <FilePatch patch={change.patch} /> : <p>{t('roundPatchMissing')}</p>}
          </details>
        ))
      )}
    </details>
  )
}
export function FilePatch({ patch }: { patch: string }) {
  const { t } = useLocale()
  const start = patch.indexOf('\n@@ ')
  const hunks = start < 0 ? patch : patch.slice(start + 1)
  const lines = hunks.replace(/\n$/, '').split('\n')
  return (
    <pre className="ha-file-code ha-file-patch" aria-label={t('fileChanges')}>
      {lines.length > 2000
        ? hunks
        : lines.map((line, index) => (
            <span key={index} data-line={line[0]}>
              {line}
              {'\n'}
            </span>
          ))}
    </pre>
  )
}
