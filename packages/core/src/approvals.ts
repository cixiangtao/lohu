import {
  messageText,
  type ChatAccess,
  type ComputerAccess,
  type MessageReference,
  type Mode,
  type ToolApproval,
  type WorkAccess,
  type WorkPermissions,
} from '@lohu/protocol'
import type { SessionStore, ToolRequest } from './contracts.ts'

interface AccessStore<T> {
  read(): T
  write(access: T): Promise<void>
}

/** Hosts may also expose a broader Work grant alongside the original desktop setting. */
export interface ComputerAccessStore extends AccessStore<ComputerAccess> {
  work?: AccessStore<WorkAccess>
}

interface PendingApproval {
  mode: Mode
  session: string
  target: ToolApproval['target']
  deciding?: boolean
  decide(allow: boolean, code?: MessageReference['code']): void
}

/** Resolves decisions in the process that owns the suspended tool call. */
export function createToolApprovals(
  sessions: Pick<SessionStore, 'append' | 'workPermissions' | 'chatAccess'>,
  computerAccess?: ComputerAccessStore,
) {
  const pending = new Map<string, PendingApproval>()

  function grant(mode: Mode, session: string, target: ToolApproval['target']) {
    if (mode === 'chat') {
      if (
        (target.kind === 'mcp' || target.kind === 'schedule' || target.kind === 'proxy') &&
        sessions.chatAccess?.get(session) === 'auto'
      )
        return 'CHAT_ACCESS_APPROVED'
      return
    }
    const access = sessions.workPermissions
      ? sessions.workPermissions.get(session)?.access
      : (computerAccess?.work?.read() ?? (computerAccess?.read() === 'full' ? 'desktop' : 'ask'))
    if (access === 'full') return 'WORK_ACCESS_APPROVED'
    if (access === 'desktop' && target.kind === 'computer') return 'COMPUTER_USE_APPROVED'
  }

  function reconsider(session?: string) {
    for (const approval of pending.values()) {
      if (session !== undefined && approval.session !== session) continue
      const code = grant(approval.mode, approval.session, approval.target)
      if (code) approval.decide(true, code)
    }
  }

  function setSessionPermissions(session: string, permissions: WorkPermissions, expected?: WorkPermissions) {
    if (!sessions.workPermissions?.set(session, permissions, expected)) return false
    reconsider(session)
    return true
  }

  async function setAccess<T>(store: AccessStore<T> | undefined, access: T) {
    if (!store) return false
    await store.write(access)
    if (!sessions.workPermissions) reconsider()
    return true
  }

  return {
    setSessionChatAccess(session: string, access: ChatAccess, expected: ChatAccess) {
      if (!sessions.chatAccess?.set(session, access, expected)) return false
      reconsider(session)
      return true
    },
    setSessionPermissions,
    get computerAccess() {
      return computerAccess?.read()
    },
    setComputerAccess: (access: ComputerAccess) => setAccess(computerAccess, access),
    get workAccess() {
      return computerAccess?.work?.read()
    },
    setWorkAccess: (access: WorkAccess) => setAccess(computerAccess?.work, access),
    request(
      mode: Mode,
      session: string,
      run: string,
      call: ToolRequest,
      target: ToolApproval['target'],
      signal: AbortSignal,
    ) {
      signal.throwIfAborted()
      if (grant(mode, session, target)) return Promise.resolve(true)
      const canAlwaysAllow =
        mode === 'work' && target.kind === 'computer' && Boolean(sessions.workPermissions || computerAccess)
      const approval: ToolApproval = {
        id: crypto.randomUUID(),
        callId: call.id,
        target,
        ...(canAlwaysAllow && { canAlwaysAllow: true }),
        ...(canAlwaysAllow && sessions.workPermissions && { alwaysScope: 'session' as const }),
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
          mode,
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
        approval.mode !== 'work' ||
        approval.target.kind !== 'computer'
      )
        return false
      approval.deciding = true
      try {
        const policy = sessions.workPermissions?.get(session)
        if (policy)
          return setSessionPermissions(
            session,
            { ...policy, access: policy.access === 'full' ? 'full' : 'desktop' },
            policy,
          )
        return !sessions.workPermissions && (await setAccess(computerAccess, 'full'))
      } finally {
        approval.deciding = false
      }
    },
  }
}
