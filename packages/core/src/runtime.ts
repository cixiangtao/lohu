import { realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, parse, resolve } from 'node:path'
import { Context, type Component } from 'cordis'
import { currentGoal, messageText, type GoalAction, LocalizedError, runStatusForEvent } from '@lohu/protocol'
import type {
  ChatEditRequest,
  CompactResult,
  ContextPreviewRequest,
  ComputerAccess,
  DirectWorkRequest,
  Mode,
  ModelRunOptions,
  Run,
  RunRequest,
  QueueAction,
  Session,
  SessionScope,
  WorkAccess,
  WorkPermissions,
  WorkRequest,
  WorkSource,
  Workspace,
} from '@lohu/protocol'
import {
  runNotice,
  service,
  transcript,
  ModelUnavailable,
  SessionBusy,
  ToolOutcomeUnknown,
  WorkspaceError,
  type AgentEvent,
  type HistoryRecords,
  type LoopInput,
  type OutputPayload,
  type LoopService,
  type ModelProvider,
  type ModelSelection,
  type Profile,
  type QueueClaim,
  type SkillProvider,
  type ToolProvider,
  type ToolScope,
  type ToolService,
} from './contracts.ts'
import { sqliteSessions } from './plugins/sessions.ts'
import { findFileReferences } from './plugins/file-references.ts'
import { createWorkspaceTools, workspaceTools } from './plugins/tools.ts'
import { createModelLoop, createScriptedLoop, scriptedLoop } from './plugins/loops.ts'
import { createWorkLoop, workContinuation, workInstructions, workPrompt, workTools } from './plugins/work.ts'
import { interruptedWork } from './plugins/work-checkpoint.ts'
import { resolveWorkLimits, type WorkExecutionLimits } from './plugins/work-budget.ts'
import { prepareContext } from './plugins/context.ts'
import { createHistoryTools, readProjectHistory, searchProjectHistory } from './plugins/history.ts'
import { createToolApprovals, type ComputerAccessStore } from './approvals.ts'
import { openManagedWorkspaceRoot } from './plugins/managed-workspace.ts'
import { resolveWorkPermissions } from './work-permissions.ts'
import { captureWorktree, reviewWorktree } from './plugins/git-review.ts'
import { compactHistory } from './plugins/manual-compact.ts'
import { createWorkGoals, newGoal } from './plugins/work-goals.ts'
import { prepareToolOutput } from './plugins/tool-outputs.ts'
import { createProjectContext, type ProjectContextOptions } from './plugins/project-context.ts'
import { createWorkFlow } from './plugins/workflow.ts'
import type { WorkDecision } from '@lohu/protocol'

const isWork = (session: Session) => session.mode === 'work' || Boolean(session.work)
const serviceShutdown = Symbol('Lohu service shutdown')
const goalPause = Symbol('Work goal paused by the user')

function historyLookup(source?: WorkSource) {
  return source ? ('session-and-source' as const) : ('session' as const)
}

function chatTurnsBefore(session: Session | undefined, runId: string) {
  if (!session || isWork(session)) throw new SessionBusy({ code: 'CHAT_EDIT_SOURCE_INVALID' })
  const index = session.runs.findIndex(({ id }) => id === runId)
  if (index < 0 || session.runs[index].status === 'running')
    throw new SessionBusy({ code: 'CHAT_EDIT_SOURCE_INVALID' })
  return session.runs.slice(0, index)
}

function temporaryModelError(error: unknown) {
  if (!(error instanceof Error) || !('status' in error)) return false
  if ('code' in error && (error.code === 'insufficient_quota' || error.code === 'billing_hard_limit_reached'))
    return false
  const { status } = error
  return (
    status === undefined ||
    status === 408 ||
    status === 429 ||
    (typeof status === 'number' && status >= 500 && status < 600)
  )
}

/** Assigns each advertised tool to the first service that provides it. */
function combineTools(mode: Mode, sources: readonly ToolService[]): ToolService {
  const readOnly = mode === 'chat'
  const catalog: ToolService['catalog'] = []
  const owners = new Map<string, ToolService>()
  for (const source of sources) {
    if (readOnly && source.readOnly !== true) continue
    for (const tool of source.catalog) {
      if (owners.has(tool.name)) continue
      owners.set(tool.name, source)
      catalog.push(tool)
    }
  }
  function owner(name: string) {
    const source = owners.get(name)
    if (!source) throw new LocalizedError({ code: readOnly ? 'CHAT_READ_ONLY' : 'TOOL_UNKNOWN' })
    return source
  }
  return {
    catalog,
    readOnly,
    waitsForUser: (call) => owners.get(call.name)?.waitsForUser?.(call) ?? false,
    approval: (call, signal) => owner(call.name).approval?.(call, signal),
    execute: (call, ...args) => owner(call.name).execute(call, ...args),
  }
}

export interface RuntimeConfig {
  projectContext?: ProjectContextOptions
  profile: Profile
  directory: string
  database: string
  /** When configured, the built-in session store creates dated directories for default chats and tasks. */
  managedWorkspaceRoot?: string
  /** Retires a former built-in workspace from new-session choices while retaining historical bindings. */
  legacyDefaultWorkspace?: string
  /** Suspend model-directed writes and external calls until the host's operator decides. */
  toolApprovals?: boolean
  /** Overrides the token and active time per segment of a resumable Work run. */
  workLimits?: Partial<WorkExecutionLimits>
  computerAccess?: ComputerAccessStore
  /** Cordis services for the host. `toolProvider` contributes tools alongside the selected base tool service. */
  plugins?: Partial<
    Record<
      'sessions' | 'tools' | 'toolProvider' | 'skillProvider' | 'loop' | 'model' | 'modelProvider',
      Component<void>
    >
  >
}

/** The web host consumes the same session and loop contracts in either profile. */
export async function createRuntime(config: RuntimeConfig) {
  const workLimits = resolveWorkLimits(config.workLimits)
  const plugins = config.plugins ?? {}
  const managedRoot =
    !plugins.sessions && config.managedWorkspaceRoot
      ? await openManagedWorkspaceRoot(config.managedWorkspaceRoot)
      : undefined
  const directory = await realpath(config.directory).catch((error: unknown) => {
    if (plugins.tools) return resolve(config.directory)
    throw error
  })
  const { legacyDefaultWorkspace: legacyDirectory } = config
  const legacyDefaultWorkspace = legacyDirectory
    ? await realpath(legacyDirectory).catch(() => resolve(legacyDirectory))
    : undefined
  const ctx = new Context()
  let selectModel: ModelProvider['current'] = () => undefined
  let toolProvider: ToolProvider | undefined
  let skillProvider: SkillProvider | undefined
  try {
    if (plugins.sessions) await ctx.use(plugins.sessions)
    else
      await ctx.use(sqliteSessions, {
        path: config.database,
        directory,
        managedRoot,
        legacyDefaultWorkspace,
        defaultWorkAccess: config.toolApprovals
          ? () =>
              config.computerAccess?.work?.read() ??
              (config.computerAccess?.read() === 'full' ? 'desktop' : 'ask')
          : undefined,
      })
    if (plugins.tools) await ctx.use(plugins.tools)
    else await ctx.use(workspaceTools, directory)
    if (plugins.model) await ctx.use(plugins.model)
    if (plugins.modelProvider) {
      await ctx.use(plugins.modelProvider)
      const provider = service(ctx, 'modelProvider')
      selectModel = (name, options) => provider.current(name, options)
    } else if (config.profile === 'model' && plugins.model) {
      const model = service(ctx, 'model')
      selectModel = (name) => (name === undefined ? { service: model } : undefined)
    }
    if (config.profile === 'model' && !plugins.loop && !selectModel())
      throw new Error('模型循环需要已配置的模型插件')
    if (plugins.toolProvider) await ctx.use(plugins.toolProvider)
    if (plugins.skillProvider) await ctx.use(plugins.skillProvider)
    await ctx.use(plugins.loop ?? scriptedLoop)
    for (const key of ['sessions', 'tools', 'loop'] as const) service(ctx, key)
    if (plugins.toolProvider) toolProvider = service(ctx, 'toolProvider')
    if (plugins.skillProvider) skillProvider = service(ctx, 'skillProvider')
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }

  const sessions = service(ctx, 'sessions')
  const projectFor = sessions.projectHistory?.bind(sessions)
  const operatorSearch = sessions.sessionSearch?.bind(sessions)
  function historyReader(records: HistoryRecords) {
    return {
      search: (query: string, skip: number, signal?: AbortSignal) =>
        searchProjectHistory(records, query, skip, sessions.outputs, signal),
      read: (session: string, run: string, event: number, offset: number) =>
        readProjectHistory(records, session, run, event, offset, sessions.outputs),
    }
  }
  const emptyHistory = createHistoryTools(
    () => ({ current: [], source: [] }),
    sessions.outputs,
    projectFor && (() => undefined),
  )
  const getRun =
    sessions.getRun?.bind(sessions) ??
    ((session: string, id: string) => sessions.get(session)?.runs.find((run) => run.id === id))
  const resumableWork = typeof sessions.transitionWork === 'function'
  const limits = resumableWork ? workLimits : undefined
  function workStart(selection: ModelSelection) {
    if (resumableWork)
      return {
        kind: 'work-start' as const,
        text: '',
        model: selection.name,
        reasoningEffort: selection.reasoningEffort,
      }
  }
  const approvals = config.toolApprovals ? createToolApprovals(sessions, config.computerAccess) : undefined
  const workflow = sessions.annotate && createWorkFlow(sessions)
  const defaultLoop = service(ctx, 'loop')
  const defaultProfile = plugins.loop ? config.profile : 'scripted'
  const tools = service(ctx, 'tools')
  const workspaces = sessions.workspaces
  function workspaceFor(id?: string) {
    if (id === undefined) return workspaces?.defaultWorkspace
    const workspace = workspaces?.get(id)
    if (!workspace) throw new WorkspaceError({ code: 'WORKSPACE_NOT_FOUND' })
    return workspace
  }
  function resolveScope({ mode, sessionId, workspaceId }: SessionScope) {
    const session = sessionId ? sessions.get(sessionId) : undefined
    if (sessionId && (!session || isWork(session) !== (mode === 'work')))
      throw new SessionBusy({ code: 'SESSION_MODE_MISMATCH' })
    return { session, workspace: workspaceFor(session ? session.workspaceId : workspaceId) }
  }
  function toolScope(
    mode: Mode,
    workspace: Workspace | undefined,
    runId?: string,
    sessionId?: string,
    model?: ModelSelection,
  ): ToolScope {
    return {
      mode,
      directory: workspace?.directory ?? directory,
      ...(mode === 'work' &&
        sessionId &&
        sessions.workPermissions && {
          permissions: () => sessions.workPermissions?.get(sessionId),
          watchPermissions: (listener: () => void) => sessions.subscribe(sessionId, listener),
        }),
      runId,
      sessionId,
      model: model?.name,
      imageInput: model?.service.imageInput,
      webSearch: model?.webSearch,
      workspaceId: workspace?.id,
      workspaceParentId: workspace?.parentId,
    }
  }
  function toolsFor(
    scope: ToolScope,
    skillTools?: ToolService,
    history = emptyHistory,
    goalTools?: ToolService,
  ): ToolService {
    const { mode, directory: root, permissions } = scope
    const extraRoots =
      permissions &&
      (() => {
        const grant = permissions()
        return grant?.sandbox === 'full' ? [parse(root).root] : (grant?.writableDirectories ?? [])
      })
    const readTools =
      plugins.tools || (root === directory && !extraRoots && !scope.imageInput)
        ? tools
        : createWorkspaceTools(root, extraRoots, scope.imageInput)
    const base = mode === 'work' ? workTools(root, readTools, extraRoots, permissions) : readTools
    const controls = mode === 'work' && workflow
    const combined = combineTools(mode, [
      base,
      history,
      ...(goalTools ? [goalTools] : []),
      ...(controls ? [controls.tools(scope)] : []),
      ...(toolProvider?.forScope({ ...scope }) ?? []),
      ...(skillTools ? [skillTools] : []),
    ])
    if (!controls || !scope.sessionId) return combined
    return {
      ...combined,
      approval(call, signal) {
        controls.guard(scope.sessionId, call.name)
        return combined.approval?.(call, signal)
      },
      execute(call, ...args) {
        controls.guard(scope.sessionId, call.name)
        return combined.execute(call, ...args)
      },
    }
  }
  async function capabilities(
    scope: ToolScope,
    prompt = '',
    history = emptyHistory,
    draft?: Pick<ContextPreviewRequest, 'writableDirectories' | 'draftGoal'>,
    prior: readonly Run[] = [],
  ) {
    const skills = await skillProvider?.forScope({ ...scope }, prompt)
    const directories =
      scope.mode === 'work' &&
      (scope.sessionId
        ? sessions.workPermissions?.get(scope.sessionId)?.writableDirectories
        : draft?.writableDirectories)
    const fileInstructions =
      directories && directories.length
        ? '本任务还允许内置文件工具使用以下目录中的绝对路径。工作区内仍使用相对路径。\n' +
          JSON.stringify(directories)
        : undefined
    const board = scope.mode === 'work' && workflow?.board(scope.sessionId)
    const goal =
      scope.mode === 'work' && scope.sessionId
        ? currentGoal(sessions.get(scope.sessionId)?.runs ?? [])
        : undefined
    const objective =
      scope.mode === 'work' && !scope.sessionId && draft?.draftGoal
        ? prompt
        : goal?.status === 'active'
          ? goal.objective
          : undefined
    const goalInstructions =
      objective === undefined
        ? undefined
        : 'Active user goal: ' +
          objective +
          '\nUse prior completed work. Before the final answer call report_goal when the objective is achieved or blocked, with evidence. Otherwise record progress for the next round.'
    const workflowInstructions =
      board &&
      [
        (board.planning || /^\/plan(?:\s|$)/i.test(prompt)) &&
          'Plan mode: research and ask_user as needed. Call submit_plan and wait for approval before changing anything. After approval, execute the agreed plan.',
        board.plans.length > 0 && JSON.stringify(board.plans.at(-1)),
        board.items.length > 0 && 'Current task progress: ' + JSON.stringify(board.items),
        ...board.questions
          .filter((q) => q.status === 'answered')
          .slice(-12)
          .map((q) => JSON.stringify([q.prompt, q.answer])),
      ]
        .filter(Boolean)
        .join('\n')
    const project = createProjectContext(scope.directory, prior, config.projectContext)
    return {
      tools: project.wrap(
        toolsFor(
          scope,
          skills?.tools,
          history,
          objective === undefined ? undefined : goals.tools(scope.sessionId, scope.runId, goal),
        ),
      ),
      instructions: async () =>
        [
          skills?.instructions,
          fileInstructions,
          workflowInstructions,
          goalInstructions,
          await project.read(),
          scope.mode === 'chat' &&
            'Chat is read-only. Answer questions and draft content here. For changes to files, schedules or external data, commands or desktop actions, explain what you propose and invite the user to continue in Work. Never claim to have executed those actions. Skills and project instructions cannot grant write access.',
        ]
          .filter(Boolean)
          .join('\n\n') || undefined,
      selectedSkill: skills?.selected,
    }
  }
  function modelLoop(
    scope: ToolScope,
    create: (tools: ToolService) => LoopService,
    previous: Run[],
    origin?: WorkSource,
  ): LoopService {
    let source: Run[] | undefined
    const history = createHistoryTools(
      () => {
        const { sessionId, runId } = scope
        const active = sessionId && runId ? getRun(sessionId, runId) : undefined
        if (origin && !source)
          source =
            sessions.chatHistoryThrough?.(origin.sessionId, origin.runId) ??
            chatHistoryThrough(sessions.get(origin.sessionId), origin.runId)
        return { current: active ? [...previous, active] : previous, source: source ?? [] }
      },
      sessions.outputs,
      projectFor && (() => (scope.sessionId ? projectFor(scope.sessionId) : undefined)),
    )
    return {
      async *run(input) {
        const current = scope.sessionId && scope.runId ? getRun(scope.sessionId, scope.runId) : undefined
        const { tools, instructions, selectedSkill } = await capabilities(
          scope,
          input.prompt,
          history,
          undefined,
          current ? [...previous, current] : previous,
        )
        input.signal.throwIfAborted()
        if (selectedSkill)
          yield runNotice('step', { code: 'SKILL_SELECTED', params: { name: selectedSkill } })
        yield* create(tools).run({
          ...input,
          historyRuns: current?.events.some((event) => event.kind === 'resumed') ? undefined : previous,
          refreshInstructions: instructions,
          planPending:
            scope.mode === 'work' && workflow ? () => workflow.board(scope.sessionId).planning : undefined,
          historyLookup: historyLookup(origin),
        })
      },
    }
  }
  function chatLoop(
    workspace: Workspace | undefined,
    session: string,
    id: string,
    previous: Run[],
    selected?: ModelSelection,
  ) {
    if (plugins.loop) return defaultLoop
    if (selected)
      return modelLoop(
        toolScope('chat', workspace, id, session, selected),
        (tools) => createModelLoop(selected, tools),
        previous,
      )
    return {
      // Resolve providers inside drive so a configuration error also finishes this run.
      async *run(input) {
        const tools = toolsFor(toolScope('chat', workspace, id, session))
        yield* createScriptedLoop(tools).run(input)
      },
    } satisfies LoopService
  }
  const finishing = new Set<string>()
  const jobs = new Map<string, { controller: AbortController; done: Promise<void>; followUps: string[] }>()
  const compacting = new Map<string, AbortController>()
  let closing = false
  const queueStore = sessions.queue
  const goals = createWorkGoals(sessions, {
    closing: () => closing,
    start(session) {
      if (drainQueue(session.id)) return
      const settings = session.runs.at(-1)?.events.find((e) => e.kind === 'work-start')
      start(
        session.id,
        messageText({ code: 'WORK_GOAL_NEXT' }),
        settings?.model,
        { reasoningEffort: settings?.reasoningEffort },
        session.cursor,
      )
    },
    resume(session, automatic) {
      resumeWork(session.id, session.runs.at(-1)!.id, session.cursor, automatic)
    },
    stop(run, pause) {
      jobs.get(run)?.controller.abort(pause ? goalPause : undefined)
    },
  })
  const describe = ({ catalog }: ToolService) =>
    catalog.map(({ name, description, descriptionMessage }) => ({ name, description, descriptionMessage }))
  async function drive(
    sessionId: string,
    id: string,
    loop: LoopService,
    input: LoopInput,
    resumable: boolean,
  ) {
    const reviewStore = resumable && sessions.reviewBaselines
    let baseline: Awaited<ReturnType<typeof captureWorktree>> | undefined
    const workspace = reviewStore
      ? (workspaceFor(sessions.get(sessionId)?.workspaceId)?.directory ?? directory)
      : directory
    async function finish(event: AgentEvent) {
      finishing.add(id)
      if (baseline) {
        const review = await reviewWorktree(workspace, baseline)
        if (review) sessions.append(id, review)
      }
      sessions.append(id, event)
    }
    try {
      if (reviewStore) {
        const saved = reviewStore.get(id)
        baseline = saved
          ? JSON.parse(saved)
          : getRun(sessionId, id)?.events.some((e) => e.kind === 'resumed')
            ? { state: 'unavailable' }
            : await captureWorktree(workspace)
        if (!saved) reviewStore.save(id, JSON.stringify(baseline))
      }
      let pending: OutputPayload | undefined
      const prepareResult: LoopInput['prepareResult'] = sessions.outputs
        ? (result, images) =>
            prepareToolOutput(sessionId, id, result, images, (data) => {
              pending = data
            })
        : undefined
      for await (const event of loop.run({ ...input, prepareResult, storedOutputs: sessions.outputs })) {
        // A tool may already have written a document when a cancellation arrives.
        if (event.kind !== 'result' && event.kind !== 'usage') input.signal.throwIfAborted()
        const status = runStatusForEvent(event.kind)
        if (status && status !== 'running') {
          await finish(event)
          return
        }
        if (event.kind === 'result') {
          const result = event.output ? event : (prepareResult?.(event) ?? event)
          sessions.append(id, result, pending)
          pending = undefined
        } else sessions.append(id, event)
      }
      throw new LocalizedError({ code: 'RUN_NO_TERMINAL_EVENT' })
    } catch (error) {
      let event: AgentEvent
      if (
        resumable &&
        (input.signal.reason === serviceShutdown ||
          input.signal.reason === goalPause ||
          (!input.signal.aborted && error instanceof ToolOutcomeUnknown))
      ) {
        const events = sessions.get(sessionId)?.runs.find((run) => run.id === id)?.events ?? []
        event = interruptedWork(events)
      } else if (input.signal.aborted) event = runNotice('cancelled', { code: 'RUN_CANCELLED' })
      else if (resumable && temporaryModelError(error))
        event = runNotice('paused', { code: 'WORK_PAUSED_MODEL' })
      else if (error instanceof Error && 'status' in error)
        event = runNotice('error', {
          code: 'MODEL_REQUEST_FAILED',
          params: { status: typeof error.status === 'number' ? error.status : { code: 'MODEL_CONNECTION' } },
        })
      else if (error instanceof LocalizedError && error.notice) event = runNotice('error', error.notice)
      else if (error instanceof Error) event = { kind: 'error', text: error.message }
      else event = runNotice('error', { code: 'RUN_FAILED' })
      await finish(event)
    }
  }

  function launch(
    sessionId: string,
    id: string,
    loop: LoopService,
    prompt: string,
    history: LoopInput['history'],
    mode: Mode = 'chat',
  ) {
    const controller = new AbortController()
    const followUps =
      sessions
        .get(sessionId)
        ?.runs.at(-1)
        ?.events.filter((event) => event.kind === 'follow-up')
        .map((event) => event.text) ?? []
    const done = drive(
      sessionId,
      id,
      loop,
      {
        prompt,
        history,
        signal: controller.signal,
        followUps,
        authorize:
          approvals &&
          ((call, target) => approvals.request(mode, sessionId, id, call, target, controller.signal)),
      },
      mode === 'work' && resumableWork,
    ).finally(() => {
      finishing.delete(id)
      if (jobs.get(id)?.controller === controller) jobs.delete(id)
      if (!closing)
        setImmediate(() => {
          if (closing) return
          if (mode === 'work')
            goals.advance(sessionId, controller.signal.reason === goalPause ? 'goal-pause' : 'finish')
          drainQueue(sessionId)
        })
    })
    jobs.set(id, { controller, done, followUps })
    return { id, done }
  }

  function existingWork(taskId: string, prompt: string, workspaceId?: string, source?: WorkSource) {
    const task = sessions.get(taskId)
    if (!task) return
    const job = task.runs[0]
    const boundId = task.workspaceId ?? workspaces?.defaultWorkspace.id
    const sameWorkspace =
      boundId === workspaceId ||
      (!source &&
        boundId !== undefined &&
        workspaceId !== undefined &&
        workspaces?.get(boundId)?.parentId === workspaceId)
    if (
      task.mode !== 'work' ||
      job?.prompt !== prompt ||
      !sameWorkspace ||
      task.work?.sessionId !== source?.sessionId ||
      task.work?.runId !== source?.runId
    )
      throw new SessionBusy({ code: 'WORK_ID_IN_USE' })
    return { id: job.id, done: jobs.get(job.id)?.done ?? Promise.resolve() }
  }

  function launchWork(
    { taskId, model, reasoningEffort, prompt, workspaceId, permissions, goal }: DirectWorkRequest,
    origin?: { source: WorkSource; runs: Run[] },
  ) {
    const workspace = workspaceFor(workspaceId)
    const existing = existingWork(taskId, prompt, workspace?.id, origin?.source)
    if (existing) return existing
    if (!sessions.beginWork) throw new SessionBusy({ code: 'WORK_UNSUPPORTED' })
    if (model === null) throw new ModelUnavailable({ code: 'WORK_MODEL_REQUIRED' })
    const options = { reasoningEffort }
    const executor = selectModel(model, options)
    const summarizer = origin && selectModel(model, options)
    if (!executor || (origin && !summarizer)) throw new ModelUnavailable({ code: 'WORK_MODEL_REQUIRED' })
    const handoff =
      origin && summarizer ? { kind: 'handoff' as const, source: origin.runs, summarizer } : undefined
    if (permissions && (!approvals || !sessions.workPermissions))
      throw new WorkspaceError({ code: 'WORK_ACCESS_INVALID' })
    const id = sessions.beginWork(
      taskId,
      prompt,
      origin?.source,
      workspace?.id,
      workStart(executor),
      permissions && resolveWorkPermissions(permissions),
      goal && newGoal(goal, 1),
    )
    if (id) {
      const bound = managedRoot ? workspaceFor(sessions.get(taskId)?.workspaceId) : workspace
      const loop = modelLoop(
        toolScope('work', bound, id, taskId, executor),
        (tools) => createWorkLoop(executor, tools, { preparation: handoff, limits }),
        [],
        origin?.source,
      )
      return launch(taskId, id, loop, prompt, [], 'work')
    }
    const concurrent = existingWork(taskId, prompt, workspace?.id, origin?.source)
    if (concurrent) return concurrent
    throw new SessionBusy({ code: 'WORK_CREATE_FAILED' })
  }
  function chatHistoryThrough(session: Session | undefined, runId: string) {
    if (!session || isWork(session)) return []
    const index = session.runs.findIndex(({ id }) => id === runId)
    if (index >= 0) return session.runs.slice(0, index + 1)
    return sessions.chatHistoryThrough?.(session.id, runId) ?? []
  }
  function start(
    session: string,
    prompt: string,
    model?: string | null,
    options?: ModelRunOptions,
    expectedCursor?: number,
    queued?: QueueClaim,
  ) {
    const snapshot = sessions.get(session)
    if (!snapshot) throw new LocalizedError({ code: 'SESSION_NOT_FOUND' })
    const selected = model === null ? undefined : selectModel(model, options)
    const workspace = workspaceFor(snapshot.workspaceId)
    if (isWork(snapshot)) {
      if (!selected) throw new ModelUnavailable({ code: 'WORK_MODEL_REQUIRED' })
      const { history, instructions } = workContinuation(snapshot.runs)
      const id = sessions.begin(
        session,
        'model',
        prompt,
        workStart(selected),
        queued ? snapshot.cursor : expectedCursor,
        queued,
      )
      const loop = modelLoop(
        toolScope('work', workspace, id, session, selected),
        (tools) =>
          createWorkLoop(selected, tools, {
            preparation: { kind: 'continue', instructions },
            limits,
          }),
        snapshot.runs,
        snapshot.work,
      )
      return launch(session, id, loop, prompt, history, 'work')
    }
    if (!selected && (model || options?.reasoningEffort))
      throw new ModelUnavailable({ code: 'MODEL_UNAVAILABLE' })
    const history = transcript(snapshot.runs)
    const id = sessions.begin(
      session,
      selected ? 'model' : defaultProfile,
      prompt,
      undefined,
      queued ? snapshot.cursor : expectedCursor,
      queued,
      selected?.name,
    )
    const loop = chatLoop(workspace, session, id, snapshot.runs, selected)
    return launch(session, id, loop, prompt, history)
  }
  function resumeWork(session: string, runId: string, cursor: number, automatic = false) {
    const snapshot = sessions.get(session)
    const run = snapshot?.runs.at(-1)
    if (
      !snapshot ||
      !isWork(snapshot) ||
      run?.id !== runId ||
      run.status !== 'paused' ||
      snapshot.cursor !== cursor
    )
      throw new SessionBusy({ code: 'WORK_NOT_PAUSED' })
    const previous = snapshot.runs.slice(0, -1)
    const settings = run.events.find((event) => event.kind === 'work-start')
    const model = selectModel(settings?.model, { reasoningEffort: settings?.reasoningEffort })
    if (!model) throw new ModelUnavailable({ code: 'WORK_MODEL_REQUIRED' })
    const context = previous.length ? workContinuation(previous) : undefined
    const sourceId = !previous.length && !run.events.some((event) => event.kind === 'brief') && snapshot.work
    const source = sourceId ? chatHistoryThrough(sessions.get(sourceId.sessionId), sourceId.runId) : []
    if (sourceId && !source.length) throw new SessionBusy({ code: 'WORK_SOURCE_REQUIRED' })
    const preparation = context
      ? { kind: 'continue' as const, instructions: context.instructions }
      : source.length
        ? { kind: 'handoff' as const, source, summarizer: model }
        : undefined
    const loop = modelLoop(
      toolScope('work', workspaceFor(snapshot.workspaceId), runId, session, model),
      (tools) => createWorkLoop(model, tools, { preparation, limits, events: run.events }),
      previous,
      snapshot.work,
    )
    if (!sessions.transitionWork?.(session, runId, cursor, 'resumed', automatic))
      throw new SessionBusy({ code: 'WORK_NOT_PAUSED' })
    // A paused run can already contain a durable summary of its preceding turns.
    return launch(session, runId, loop, run.prompt, transcript(snapshot.runs), 'work')
  }
  function followUp(session: string, id: string, messageId: string, text: string, queued?: QueueClaim) {
    const run = sessions.get(session)?.runs.at(-1)
    if (run?.id !== id) return false
    const existing = run.events.find((event) => event.kind === 'follow-up' && event.messageId === messageId)
    if (existing) return !queued && existing.text === text
    const job = jobs.get(id)
    if (
      !job ||
      finishing.has(id) ||
      job.controller.signal.aborted ||
      run.status !== 'running' ||
      run.profile !== 'model'
    )
      return false
    if (!text.trim() || text.length > 8000 || job.followUps.join('').length + text.length > 32_000)
      throw new LocalizedError({ code: 'FOLLOW_UP_LIMIT' })
    if (queued) queueStore!.steer(session, queued, id)
    else sessions.append(id, { kind: 'follow-up', messageId, text })
    job.followUps.push(text)
    approvals?.supersede(session)
    workflow?.supersede(session, id, text)
    return true
  }
  // The store claims the FIFO head together with the new run, including when two hosts wake at once.
  function drainQueue(session: string): boolean {
    if (closing || !queueStore) return false
    const item = queueStore.head(session)
    if (!item) return false
    const last = sessions.get(session)?.runs.at(-1)
    if (!last || last.status === 'paused') return false
    if (last.status === 'running' || item.problem) return true
    try {
      const job = start(
        session,
        item.prompt,
        item.model,
        { reasoningEffort: item.reasoningEffort },
        undefined,
        item,
      )
      void job.done.catch((error) => console.error('Queued turn failed to persist', error))
    } catch (error) {
      if (error instanceof SessionBusy) setImmediate(() => drainQueue(session))
      else
        queueStore.block(
          session,
          item,
          error instanceof LocalizedError && error.notice ? error.notice : { code: 'QUEUE_START_FAILED' },
        )
    }
    return true
  }
  function afterQueueChange(session: string) {
    const snapshot = sessions.get(session)
    const status = snapshot?.runs.at(-1)?.status
    if (!status || status === 'running' || status === 'paused') return
    if (snapshot?.mode === 'work') goals.advance(session, 'finish')
    drainQueue(session)
  }
  function checkedPrompt(prompt: string) {
    const text = prompt.trim()
    if (!text || prompt.length > 8000)
      throw new LocalizedError({ code: 'INVALID_PROMPT', params: { min: 1, max: 8000 } })
    return text
  }
  const queue = queueStore && {
    add(session: string, afterRun: string, id: string, request: RunRequest) {
      queueStore.add(session, afterRun, id, { ...request, prompt: checkedPrompt(request.prompt) })
      afterQueueChange(session)
    },
    change(session: string, claim: QueueClaim, change: QueueAction) {
      if (change.action === 'steer') {
        if (queueStore.wasSteered(session, claim, change.runId)) return
        const item = sessions.get(session)?.queue?.find((q) => q.id === claim.id)
        if (!item || item.revision !== claim.revision) throw new SessionBusy({ code: 'QUEUE_STALE' })
        if (!followUp(session, change.runId, item.id, item.prompt, claim))
          throw new SessionBusy({ code: 'FOLLOW_UP_STALE' })
      } else {
        queueStore.change(
          session,
          claim,
          change.action === 'edit' ? { ...change, prompt: checkedPrompt(change.prompt) } : change,
        )
        afterQueueChange(session)
      }
    },
  }
  for (const id of sessions.goalSessions?.() ?? []) goals.advance(id, 'startup')
  for (const id of queueStore?.sessions() ?? []) drainQueue(id)
  return {
    get profile(): Profile {
      return selectModel() ? 'model' : defaultProfile
    },
    get tools() {
      return describe(toolsFor(toolScope('chat', workspaceFor())))
    },
    get workTools() {
      return sessions.beginWork ? describe(toolsFor(toolScope('work', workspaceFor()))) : undefined
    },
    workspace: workspaces?.defaultWorkspace.name ?? (basename(directory) || directory),
    managedWorkspaces: Boolean(managedRoot),
    workspaces: workspaces && {
      defaultId: workspaces.defaultWorkspace.id,
      list: () => workspaces.list(),
      get: (id: string) => workspaces.get(id),
      organize: workspaces.organize?.bind(workspaces),
      async add(path: string) {
        if (!isAbsolute(path)) throw new WorkspaceError({ code: 'WORKSPACE_ABSOLUTE_PATH_REQUIRED' })
        const root = await realpath(path).catch(() => undefined)
        if (!root || !(await stat(root).catch(() => undefined))?.isDirectory())
          throw new WorkspaceError({ code: 'WORKSPACE_PATH_INVALID' })
        return workspaces.add(root)
      },
    },
    get modelName() {
      return selectModel()?.name
    },
    sessions,
    queue,
    sessionSearch: operatorSearch && ((workspaceId?: string) => historyReader(operatorSearch(workspaceId))),
    projectHistory:
      projectFor &&
      ((sessionId: string) => {
        const project = projectFor(sessionId)
        return project && historyReader(project)
      }),
    async fileReferences(
      scope: Pick<SessionScope, 'sessionId' | 'workspaceId'>,
      query: string,
      signal: AbortSignal,
    ) {
      const session = scope.sessionId ? sessions.get(scope.sessionId) : undefined
      if (scope.sessionId && !session) throw new LocalizedError({ code: 'SESSION_NOT_FOUND' })
      const workspace = workspaceFor(session ? session.workspaceId : scope.workspaceId)
      if (!session && workspace?.parentId) throw new WorkspaceError({ code: 'WORKSPACE_NOT_FOUND' })
      // New managed sessions receive an empty directory only when their first message is sent.
      if (!session && managedRoot && workspace?.id === workspaces?.defaultWorkspace.id) return []
      return findFileReferences(workspace?.directory ?? directory, query, signal)
    },
    fileScope(id: string) {
      const session = sessions.get(id)
      if (!session) return
      const root = workspaceFor(session.workspaceId)?.directory ?? directory
      const grant = isWork(session) ? sessions.workPermissions?.get(id) : undefined
      return {
        directory: root,
        extraRoots: grant?.sandbox === 'full' ? [parse(root).root] : (grant?.writableDirectories ?? []),
      }
    },
    createSession(workspaceId?: string) {
      return sessions.create(workspaceFor(workspaceId)?.id)
    },
    async availableTools(scope: SessionScope) {
      const { session, workspace } = resolveScope(scope)
      const { tools } = await capabilities(
        toolScope(scope.mode, workspace, undefined, session?.id, selectModel(scope.model)),
        '',
        emptyHistory,
        scope,
      )
      return describe(tools)
    },
    async compact(id: string, model?: string | null, signal?: AbortSignal): Promise<CompactResult> {
      const session = sessions.get(id)
      if (!session) throw new SessionBusy({ code: 'SESSION_NOT_FOUND' })
      if (
        closing ||
        compacting.has(id) ||
        session.runs.some((r) => r.status === 'running' || r.status === 'paused')
      )
        return { status: 'busy' }
      if (!sessions.annotate) throw new SessionBusy({ code: 'COMPACT_UNAVAILABLE' })
      const controller = new AbortController()
      const cancellation = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
      compacting.set(id, controller)
      try {
        cancellation.throwIfAborted()
        const record = await compactHistory({
          runs: session.runs,
          model: model === null ? undefined : selectModel(model),
          signal: cancellation,
        })
        cancellation.throwIfAborted()
        if (!record) return { status: 'empty' }
        const last = session.runs.at(-1)!
        if (!sessions.annotate(id, last.id, session.cursor, { kind: 'manual-compact', record, text: '' }))
          throw new SessionBusy({ code: 'COMPACT_STALE' })
        return { status: 'compacted', record }
      } finally {
        compacting.delete(id)
      }
    },
    async analyzeContext({ model, prompt, beforeRunId, ...scope }: ContextPreviewRequest) {
      const selected = selectModel(model)
      const service = selected?.service
      if (!service?.analyzeContext || (scope.mode === 'chat' && plugins.loop)) return null
      const { session, workspace } = resolveScope(scope)
      const runs = beforeRunId === undefined ? (session?.runs ?? []) : chatTurnsBefore(session, beforeRunId)
      const {
        tools: { catalog },
        instructions: loadInstructions,
      } = await capabilities(
        toolScope(scope.mode, workspace, undefined, session?.id, selected),
        prompt,
        emptyHistory,
        scope,
        runs,
      )
      const instructions = await loadInstructions()
      if (scope.mode === 'work') {
        const context = session ? workContinuation(session.runs) : undefined
        const { analysis } = prepareContext(service, {
          history: context?.history ?? [],
          prompt: workPrompt(context?.instructions ?? workInstructions, prompt, Boolean(session?.work)),
          taskInstructions: instructions,
          tools: catalog,
          historyLookup: historyLookup(session?.work),
        })
        const draft = Math.min(
          analysis.tokens.draft,
          service.analyzeContext({ history: [], tools: [], prompt }).tokens.draft,
        )
        return {
          ...analysis,
          tokens: {
            ...analysis.tokens,
            draft,
            instructions: analysis.tokens.instructions + analysis.tokens.draft - draft,
          },
        }
      }
      return prepareContext(service, {
        history: transcript(runs),
        prompt,
        tools: catalog,
        taskInstructions: instructions,
        historyLookup: 'session',
      }).analysis
    },
    start: (
      session: string,
      prompt: string,
      model?: string | null,
      options?: ModelRunOptions,
      expectedCursor?: number,
    ) => start(session, prompt, model, options, expectedCursor),
    /** Replaces the edited turn in the current Chat and regenerates its answer. */
    editChat(
      sessionId: string,
      runId: string,
      { editId, cursor, prompt, model, reasoningEffort }: ChatEditRequest,
    ) {
      if (!sessions.beginChatEdit) throw new SessionBusy({ code: 'CHAT_EDIT_UNSUPPORTED' })
      const snapshot = sessions.get(sessionId)
      const turns = chatHistoryThrough(snapshot, runId)
      const original = turns.at(-1)
      if (!original || original.status === 'running')
        throw new SessionBusy({ code: 'CHAT_EDIT_SOURCE_INVALID' })
      const previous = turns.slice(0, -1)
      const history = transcript(previous)
      const selected = model === null ? undefined : selectModel(model, { reasoningEffort })
      if (!selected && (model || reasoningEffort)) throw new ModelUnavailable({ code: 'MODEL_UNAVAILABLE' })
      const loop = chatLoop(workspaceFor(snapshot?.workspaceId), sessionId, editId, previous, selected)
      const started = sessions.beginChatEdit(
        sessionId,
        runId,
        editId,
        cursor,
        selected ? 'model' : defaultProfile,
        prompt,
        selected?.name,
      )
      return started
        ? launch(sessionId, editId, loop, prompt, history)
        : { id: editId, done: jobs.get(editId)?.done ?? Promise.resolve() }
    },
    startWork(sessionId: string, { taskId, sourceRunId, model, reasoningEffort, permissions }: WorkRequest) {
      const source = sessions.get(sessionId)
      const runs = chatHistoryThrough(source, sourceRunId)
      const origin = runs.at(-1)
      if (!source || !origin || origin.status !== 'answer')
        throw new SessionBusy({ code: 'WORK_SOURCE_REQUIRED' })
      return launchWork(
        {
          taskId,
          model,
          reasoningEffort,
          prompt: origin.prompt,
          workspaceId: source.workspaceId,
          permissions,
        },
        {
          source: { sessionId, runId: sourceRunId },
          runs,
        },
      )
    },
    updateGoal(id: string, expected: string | null, change: GoalAction) {
      goals.update(id, expected, change)
    },
    createWork(request: DirectWorkRequest) {
      return launchWork(request)
    },
    resumeWork,
    /** Ends a paused Work run without dispatching any remaining tools. */
    endPausedWork(session: string, run: string, cursor: number) {
      const ended = sessions.transitionWork?.(session, run, cursor, 'cancelled') ?? false
      if (ended) {
        goals.advance(session, 'finish')
        drainQueue(session)
      }
      return ended
    },
    followUp: (session: string, run: string, messageId: string, text: string) =>
      followUp(session, run, messageId, text),
    cancel(run: string) {
      if (finishing.has(run)) return false
      const job = jobs.get(run)
      job?.controller.abort()
      return !!job
    },
    decideApproval(session: string, approval: string, allow: boolean) {
      return approvals?.decide(session, approval, allow) ?? false
    },
    answerWorkItem(session: string, item: string, decision: WorkDecision) {
      return workflow?.reply(session, item, decision) ?? false
    },
    allowDesktopAlways(session: string, approval: string) {
      return approvals?.allowAlways(session, approval) ?? Promise.resolve(false)
    },
    get computerAccess() {
      return approvals?.computerAccess
    },
    setComputerAccess(access: ComputerAccess) {
      return approvals?.setComputerAccess(access) ?? Promise.resolve(false)
    },
    get workAccess() {
      return approvals?.workAccess
    },
    get supportsSessionWorkPermissions() {
      return Boolean(approvals && sessions.workPermissions)
    },
    setSessionWorkPermissions(session: string, permissions: WorkPermissions, expected?: WorkPermissions) {
      const current = sessions.workPermissions?.get(session)
      if (!current || !approvals) return false
      return approvals.setSessionPermissions(
        session,
        resolveWorkPermissions(permissions, current.writableDirectories),
        expected,
      )
    },
    setWorkAccess(access: WorkAccess) {
      return approvals?.setWorkAccess(access) ?? Promise.resolve(false)
    },
    async close() {
      closing = true
      for (const controller of compacting.values()) controller.abort(serviceShutdown)
      const active = [...jobs.values()]
      for (const job of active) job.controller.abort(serviceShutdown)
      await Promise.allSettled(active.map((job) => job.done))
      await ctx.fiber.dispose()
    },
  }
}
export type Runtime = Awaited<ReturnType<typeof createRuntime>>
