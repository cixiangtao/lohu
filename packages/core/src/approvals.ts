import { messageText, type ComputerAccess, type MessageReference, type ToolApproval } from '@lohu/protocol'
import type { SessionStore, ToolRequest } from './contracts.ts'

/** The host's persisted grant for built-in desktop tools. */
export interface ComputerAccessStore {
  read(): ComputerAccess
  write(access: ComputerAccess): Promise<void>
}

interface PendingApproval {
  session: string
  target: ToolApproval['target']
  deciding?: boolean
  decide(allow: boolean, code?: MessageReference['code']): void
}

/** Resolves decisions in the process that owns the suspended tool call. */
export function createToolApprovals(sessions: SessionStore, computerAccess?: ComputerAccessStore) {
  const pending = new Map<string, PendingApproval>()

  async function setComputerAccess(access: ComputerAccess) {
    if (!computerAccess) return false
    await computerAccess.write(access)
    if (computerAccess.read() === 'full') {
      for (const approval of pending.values()) {
        if (approval.target.kind === 'computer') approval.decide(true, 'COMPUTER_USE_APPROVED')
      }
    }
    return true
  }

  return {
    get computerAccess() {
      return computerAccess?.read()
    },
    setComputerAccess,
    request(
      session: string,
      run: string,
      call: ToolRequest,
      target: ToolApproval['target'],
      signal: AbortSignal,
    ) {
      signal.throwIfAborted()
      const canAlwaysAllow = target.kind === 'computer' && computerAccess !== undefined
      if (canAlwaysAllow && computerAccess.read() === 'full') return Promise.resolve(true)
      const approval: ToolApproval = {
        id: crypto.randomUUID(),
        callId: call.id,
        target,
        ...(canAlwaysAllow && { canAlwaysAllow: true }),
      }
      return new Promise<boolean>((resolve, reject) => {
        function clear() {
          pending.delete(approval.id)
          signal.removeEventListener('abort', abort)
        }
        function abort() {
          clear()
          reject(signal.reason)
        }
        pending.set(approval.id, {
          session,
          target,
          decide(allow, code = allow ? 'TOOL_APPROVED' : 'TOOL_DECLINED') {
            const notice: MessageReference = { code }
            try {
              sessions.append(run, {
                kind: 'approval-decision',
                approvalId: approval.id,
                allow,
                text: messageText(notice),
                notice,
              })
              resolve(allow)
            } catch (error) {
              reject(error)
            } finally {
              clear()
            }
          },
        })
        signal.addEventListener('abort', abort, { once: true })
        const notice: MessageReference = { code: 'TOOL_APPROVAL_REQUESTED' }
        try {
          sessions.append(run, { kind: 'approval', approval, text: messageText(notice), notice })
        } catch (error) {
          clear()
          reject(error)
        }
      })
    },
    supersede(session: string) {
      for (const approval of pending.values())
        if (approval.session === session) approval.decide(false, 'TOOL_SUPERSEDED')
    },
    decide(session: string, id: string, allow: boolean) {
      const approval = pending.get(id)
      if (!approval || approval.session !== session || approval.deciding) return false
      approval.deciding = true
      try {
        approval.decide(allow)
        return true
      } finally {
        approval.deciding = false
      }
    },
    async allowAlways(session: string, id: string) {
      const approval = pending.get(id)
      if (
        !approval ||
        approval.session !== session ||
        approval.deciding ||
        approval.target.kind !== 'computer'
      )
        return false
      approval.deciding = true
      try {
        return await setComputerAccess('full')
      } finally {
        approval.deciding = false
      }
    },
  }
}
