import { eventText, type Locale } from '@lohu/protocol'
import type { ServerResponse } from 'node:http'
import type { Runtime } from '@lohu/core'

/** Replays persisted changes before following new writes, including after automatic EventSource reconnects. */
export function follow(runtime: Runtime, id: string, after: number, res: ServerResponse, locale: Locale) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()
  let cursor = after
  let paused = false
  function flush() {
    if (paused || res.destroyed) return
    try {
      for (;;) {
        const batch = runtime.sessions.changes(id, cursor)
        if (!batch.length) break
        for (const change of batch) {
          cursor = change.sequence
          if (
            !res.write(
              'id: ' +
                cursor +
                '\ndata: ' +
                JSON.stringify({
                  ...change,
                  event:
                    change.event.kind === 'started' || change.event.kind === 'queue-changed'
                      ? change.event
                      : { ...change.event, text: eventText(change.event, locale) },
                }) +
                '\n\n',
            )
          ) {
            paused = true
            res.once('drain', () => {
              paused = false
              flush()
            })
            return
          }
        }
      }
    } catch {
      res.destroy()
    }
  }
  const off = runtime.sessions.subscribe(id, flush)
  const heartbeat = setInterval(() => {
    flush()
    if (!paused && !res.destroyed) res.write(': keepalive\n\n')
  }, 15000)
  res.on('close', () => {
    clearInterval(heartbeat)
    off()
  })
  flush()
}
