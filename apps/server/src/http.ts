import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Runtime } from '@lohu/core'
import {
  eventText,
  isChatAccess,
  isModelId,
  isWorkAccess,
  isWorkPermissions,
  parseModelReference,
  LocalizedError,
  messageText,
  requestLocale,
  toolDescription,
  type ApiErrorBody,
  validGoalSettings,
  type GoalAction,
  type Locale,
  type MessageCode,
  type MessageParams,
  type RuntimeInfo,
  isReasoningEffort,
  type ChatEditRequest,
  type ContextPreviewRequest,
  type DirectWorkRequest,
  type RunRequest,
  type WorkRequest,
  type WorkspaceAction,
} from '@lohu/protocol'
import { maxAttachmentBytes, type AttachmentStore } from './attachments.ts'
import type { ScheduleStore } from './schedules.ts'
import { follow } from './stream.ts'
import { previewWorkspaceFile, sendWorkspaceFile } from './workspace-file-response.ts'
import {
  listWorkspaceDirectory,
  ModelUnavailable,
  resolveWorkPermissions,
  SessionBusy,
  WorkspaceError,
} from '@lohu/core'
import { ModelSettingsError, type ModelSettingsStore } from './model-settings.ts'
import { FolderPickerError, pickWorkspaceDirectory } from './folder-picker.ts'
import type { McpSettings } from './mcp-settings.ts'
import type { SkillSettings } from './skill-settings.ts'
import type { PluginSettings } from './plugin-settings.ts'

function send(res: ServerResponse, code: number, value: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

function localizedTools(tools: RuntimeInfo['tools'], locale: Locale) {
  return tools.map((tool) => ({ ...tool, description: toolDescription(tool, locale) }))
}

const maxPromptLength = 8000

async function readJson(req: IncomingMessage, allowEmpty = false, limit = 48 * 1024): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new RangeError('Request body too large')
    chunks.push(chunk)
  }
  return allowEmpty && !size ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function runFrom(req: IncomingMessage): Promise<RunRequest> {
  const value = await readJson(req).catch(() => {
    throw new ModelSettingsError({ code: 'INVALID_RUN' })
  })
  return promptFrom(value)
}

async function chatEditFrom(req: IncomingMessage): Promise<ChatEditRequest> {
  const value = await readJson(req).catch(() => undefined)
  if (!value || typeof value !== 'object' || !('editId' in value) || !isId(value.editId))
    throw new ModelSettingsError({ code: 'INVALID_RUN' })
  return { ...promptFrom(value), editId: value.editId, cursor: cursorFrom(value) }
}

async function checkpointCursor(req: IncomingMessage) {
  return cursorFrom(await readJson(req).catch(() => undefined))
}

function cursorFrom(value: unknown, minimum = 1) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('cursor' in value) ||
    typeof value.cursor !== 'number' ||
    !Number.isSafeInteger(value.cursor) ||
    value.cursor < minimum
  )
    throw new ModelSettingsError({ code: 'INVALID_RUN' })
  return value.cursor
}

function promptFrom(value: unknown): RunRequest {
  if (
    !value ||
    typeof value !== 'object' ||
    !('prompt' in value) ||
    typeof value.prompt !== 'string' ||
    !value.prompt.trim() ||
    value.prompt.length > maxPromptLength
  )
    throw new ModelSettingsError({ code: 'INVALID_PROMPT', params: { min: 1, max: maxPromptLength } })
  return { prompt: value.prompt.trim(), ...modelFrom(value) }
}

function modelFrom(value: Record<string, unknown>) {
  const { model, reasoningEffort } = value
  if (model !== undefined && model !== null && !isModelId(model))
    throw new ModelSettingsError({ code: 'INVALID_MODEL' })
  if (reasoningEffort !== undefined && (model === null || !isReasoningEffort(reasoningEffort)))
    throw new ModelSettingsError({ code: 'INVALID_REASONING_EFFORT' })
  return { model, reasoningEffort }
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
}

function workspaceFrom(value: object) {
  if (!('workspaceId' in value) || value.workspaceId === undefined) return
  if (!isId(value.workspaceId)) throw new WorkspaceError({ code: 'INVALID_WORKSPACE_SELECTION' })
  return value.workspaceId
}

function workspaceAction(body: unknown): WorkspaceAction {
  if (body && typeof body === 'object' && 'action' in body) {
    if (body.action === 'remove') return { action: 'remove' }
    if (body.action === 'rename' && 'name' in body && typeof body.name === 'string')
      return { action: 'rename', name: body.name }
    if (
      body.action === 'move' &&
      'target' in body &&
      isId(body.target) &&
      'after' in body &&
      typeof body.after === 'boolean'
    )
      return { action: 'move', target: body.target, after: body.after }
  }
  throw new WorkspaceError({ code: 'INVALID_WORKSPACE_REQUEST' })
}

function permissionsFrom(value: object) {
  if (!('permissions' in value)) return
  if (!isWorkPermissions(value.permissions)) throw new WorkspaceError({ code: 'WORK_ACCESS_INVALID' })
  return value.permissions
}

async function contextFrom(req: IncomingMessage): Promise<ContextPreviewRequest> {
  const value = await readJson(req).catch(() => undefined)
  if (
    !value ||
    typeof value !== 'object' ||
    !('mode' in value) ||
    (value.mode !== 'chat' && value.mode !== 'work') ||
    !('model' in value) ||
    !isModelId(value.model) ||
    !('prompt' in value) ||
    typeof value.prompt !== 'string' ||
    value.prompt.length > maxPromptLength
  )
    throw new ModelSettingsError({ code: 'INVALID_CONTEXT_PREVIEW' })
  const sessionId = 'sessionId' in value ? value.sessionId : undefined
  if (sessionId !== undefined && !isId(sessionId))
    throw new ModelSettingsError({ code: 'INVALID_SESSION_SELECTION' })
  const beforeRunId = 'beforeRunId' in value ? value.beforeRunId : undefined
  if (beforeRunId !== undefined && (value.mode !== 'chat' || !sessionId || !isId(beforeRunId)))
    throw new ModelSettingsError({ code: 'INVALID_CONTEXT_PREVIEW' })
  const directories = 'writableDirectories' in value ? value.writableDirectories : undefined
  const draftGoal = 'draftGoal' in value ? value.draftGoal : undefined
  if (draftGoal !== undefined && (typeof draftGoal !== 'boolean' || value.mode !== 'work' || sessionId))
    throw new ModelSettingsError({ code: 'INVALID_CONTEXT_PREVIEW' })
  if (
    directories !== undefined &&
    (value.mode !== 'work' ||
      sessionId ||
      !Array.isArray(directories) ||
      !directories.every((dir: unknown) => typeof dir === 'string'))
  )
    throw new ModelSettingsError({ code: 'INVALID_CONTEXT_PREVIEW' })
  return {
    mode: value.mode,
    model: value.model,
    prompt: value.prompt.trim(),
    sessionId,
    beforeRunId,
    workspaceId: workspaceFrom(value),
    writableDirectories: directories,
    draftGoal,
  }
}

async function workFrom(req: IncomingMessage): Promise<WorkRequest> {
  const value = await readJson(req).catch(() => undefined)
  if (
    !value ||
    typeof value !== 'object' ||
    !('taskId' in value) ||
    !isId(value.taskId) ||
    !('sourceRunId' in value) ||
    !isId(value.sourceRunId)
  )
    throw new ModelSettingsError({ code: 'INVALID_WORK' })
  return {
    taskId: value.taskId,
    sourceRunId: value.sourceRunId,
    permissions: permissionsFrom(value),
    ...modelFrom(value),
  }
}

async function directWorkFrom(req: IncomingMessage): Promise<DirectWorkRequest> {
  const value = await readJson(req).catch(() => undefined)
  if (!value || typeof value !== 'object' || !('taskId' in value) || !isId(value.taskId))
    throw new ModelSettingsError({ code: 'INVALID_WORK' })
  const goal = 'goal' in value ? value.goal : undefined
  if (goal !== undefined && !validGoalSettings(goal))
    throw new ModelSettingsError({ code: 'WORK_GOAL_INVALID' })
  return {
    ...promptFrom(value),
    goal,
    taskId: value.taskId,
    workspaceId: workspaceFrom(value),
    permissions: permissionsFrom(value),
  }
}

export function webServer(
  runtime: Runtime,
  assets: string,
  settings?: ModelSettingsStore,
  chooseDirectory = pickWorkspaceDirectory,
  {
    devWebOrigin,
    ...extensions
  }: {
    devWebOrigin?: URL
    mcp?: McpSettings
    skills?: SkillSettings
    plugins?: PluginSettings
    schedules?: ScheduleStore
    attachments?: AttachmentStore
  } = {},
) {
  let pickingWorkspace = false
  const visibleWorkspaces = () => runtime.workspaces?.list().filter(({ parentId }) => !parentId)
  // A browser can still be showing a removed folder until the next directory refresh.
  function checkDraftWorkspace(id?: string, taskId?: string) {
    if (!id || !runtime.workspaces?.organize || id === runtime.workspaces.defaultId) return
    if (runtime.workspaces.list().some((workspace) => workspace.id === id)) return
    if (taskId && runtime.sessions.get(taskId)?.workspaceId === id) return
    throw new WorkspaceError({ code: 'WORKSPACE_NOT_FOUND' })
  }
  const config = (locale: Locale): RuntimeInfo => ({
    ...workbenchTools(locale),
    profile: runtime.profile,
    model: runtime.modelName,
    modelSettings: settings?.public(),
    modelSettingsRevision: settings?.revision(),
    modelProviders: settings?.providers(),
    computerAccess: runtime.computerAccess,
    workAccess: runtime.workAccess,
    sessionWorkPermissions: runtime.supportsSessionWorkPermissions || undefined,
    sessionChatAccess: runtime.supportsSessionChatAccess || undefined,
    workspace: runtime.workspace,
    defaultWorkspaceId: runtime.workspaces?.defaultId,
    managedWorkspaces: runtime.managedWorkspaces,
    chatEditing: typeof runtime.sessions.beginChatEdit === 'function',
    chatBranching: !!runtime.sessions.forkChat,
    sessionReadState: !!runtime.sessions.reading,
    sessionOrganization: !!runtime.sessions.organize,
    workspaceOrganization: !!runtime.workspaces?.organize,
    projectHistory: Boolean(runtime.projectHistory) || undefined,
    sessionSearch: Boolean(runtime.sessionSearch) || undefined,
    workspaces: visibleWorkspaces(),
  })
  function workbenchTools(locale: Locale) {
    const workTools = runtime.workTools
    return {
      tools: localizedTools(runtime.tools, locale),
      workTools: workTools && localizedTools(workTools, locale),
    }
  }
  return createServer(async (req, res) => {
    const locale = requestLocale(req.headers['accept-language'])
    const path = req.url?.split('?')[0] ?? ''
    function setLanguageHeaders() {
      res.setHeader('Content-Language', locale)
      res.setHeader('Vary', 'Accept-Language')
    }
    if (path.startsWith('/api/')) setLanguageHeaders()

    function fail(status: number, code: MessageCode, params?: MessageParams) {
      setLanguageHeaders()
      const body: ApiErrorBody = { error: messageText({ code, params }, locale), code, params }
      return send(res, status, body)
    }

    function sendError(status: number, error: LocalizedError) {
      if (error.notice) return fail(status, error.notice.code, error.notice.params)
      return send(res, status, { error: error.message })
    }

    const host = req.headers.host
    const allowed = ['127.0.0.1:' + req.socket.localPort, 'localhost:' + req.socket.localPort]
    if (!host || !allowed.includes(host) || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return fail(403, 'INVALID_ORIGIN')
    const method = req.method
    try {
      if (method === 'GET' && path === '/' && devWebOrigin) {
        res.writeHead(302, {
          Location: new URL(req.url ?? '/', devWebOrigin).href,
          'Cache-Control': 'no-store',
        })
        return res.end()
      }
      if (method === 'GET' && path === '/api/config') return send(res, 200, config(locale))
      if (method === 'GET' && path === '/api/file-references') {
        const params = new URL(req.url!, 'http://localhost').searchParams
        const sessionId = params.get('sessionId') ?? undefined
        const workspaceId = params.get('workspaceId') ?? undefined
        if ((sessionId !== undefined && !isId(sessionId)) || (sessionId && workspaceId !== undefined))
          return fail(400, 'INVALID_SESSION_SELECTION')
        if (workspaceId !== undefined && !isId(workspaceId)) return fail(400, 'INVALID_WORKSPACE_SELECTION')
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        const items = await runtime.fileReferences(
          { sessionId, workspaceId },
          params.get('query') ?? '',
          controller.signal,
        )
        if (!res.destroyed) send(res, 200, items)
        return
      }
      if (method === 'GET' && path === '/api/computer-access' && runtime.computerAccess)
        return send(res, 200, { access: runtime.computerAccess })
      if (method === 'GET' && path === '/api/work-access' && runtime.workAccess)
        return send(res, 200, { access: runtime.workAccess })
      if (
        method === 'POST' &&
        path === '/api/work-permissions/validate' &&
        runtime.supportsSessionWorkPermissions
      ) {
        const value = await readJson(req).catch(() => undefined)
        if (!isWorkPermissions(value)) return fail(400, 'WORK_ACCESS_INVALID')
        return send(res, 200, resolveWorkPermissions(value))
      }
      if (method === 'GET' && path === '/api/extensions/mcp' && extensions.mcp)
        return send(res, 200, extensions.mcp.list())
      if (method === 'GET' && path === '/api/extensions/plugins' && extensions.plugins)
        return send(res, 200, extensions.plugins.list())
      if (method === 'GET' && path === '/api/extensions/skills' && extensions.skills) {
        const query = new URL(req.url ?? '/', 'http://localhost').searchParams
        const workspaceId = query.get('workspaceId') ?? runtime.workspaces?.defaultId
        const workspace = workspaceId && runtime.workspaces?.get(workspaceId)
        if (!workspace) return fail(404, 'WORKSPACE_NOT_FOUND')
        return send(res, 200, await extensions.skills.list(workspace))
      }
      if (method === 'GET' && path === '/api/tools') {
        const query = new URL(req.url || '/', 'http://localhost').searchParams
        const mode = query.get('mode')
        const model = query.get('model') ?? undefined
        const sessionId = query.get('sessionId') ?? undefined
        const workspaceId = query.get('workspaceId') ?? undefined
        const draftGoal = query.get('draftGoal')
        if (
          (mode !== 'chat' && mode !== 'work') ||
          (model !== undefined && !isModelId(model)) ||
          (draftGoal !== null && (draftGoal !== '1' || mode !== 'work' || sessionId !== undefined)) ||
          (sessionId !== undefined && !isId(sessionId)) ||
          (workspaceId !== undefined && !isId(workspaceId))
        )
          return fail(400, 'INVALID_TOOL_SCOPE')
        return send(
          res,
          200,
          localizedTools(
            await runtime.availableTools({
              mode,
              model,
              sessionId,
              workspaceId,
              draftGoal: draftGoal === '1',
            }),
            locale,
          ),
        )
      }
      if (settings && method === 'GET' && (path === '/api/model-settings' || path === '/api/models')) {
        const provider = new URL(req.url ?? '/', 'http://localhost').searchParams.get('provider') ?? undefined
        return send(
          res,
          200,
          path === '/api/models' ? await settings.catalog(provider) : settings.public(provider),
        )
      }
      if (method === 'GET' && path === '/api/schedules' && extensions.schedules)
        return send(res, 200, extensions.schedules.list())
      if (method === 'GET' && path === '/api/sessions') return send(res, 200, runtime.sessions.list())
      if (method === 'GET' && path === '/api/session-list') {
        const since = new URL(req.url!, 'http://localhost').searchParams.get('since')
        const revision = runtime.sessions.reading?.revision() ?? null
        return send(res, 200, {
          revision,
          modelSettingsRevision: settings?.revision(),
          ...(revision !== null && since === String(revision)
            ? {}
            : { items: runtime.sessions.list(), workspaces: visibleWorkspaces() }),
        })
      }
      const organize = /^\/api\/sessions\/([a-f0-9-]{36})\/organize$/.exec(path)
      if (method === 'POST' && organize && runtime.sessions.organize) {
        const body = await readJson(req).catch(() => undefined)
        if (!body || typeof body !== 'object' || !('action' in body)) return fail(400, 'INVALID_SESSION')
        const { action } = body
        const change =
          action === 'rename' && 'title' in body && typeof body.title === 'string'
            ? ({ action, title: body.title } as const)
            : action === 'pin' || action === 'unpin' || action === 'archive' || action === 'restore'
              ? ({ action } as const)
              : undefined
        if (!change) return fail(400, 'INVALID_SESSION')
        return runtime.sessions.organize(organize[1], change)
          ? send(res, 200, { ok: true })
          : fail(404, 'SESSION_NOT_FOUND')
      }
      const reading = /^\/api\/sessions\/([a-f0-9-]{36})\/reading$/.exec(path)
      if (method === 'POST' && reading && runtime.sessions.reading) {
        const body = await readJson(req).catch(() => undefined)
        if (
          !body ||
          typeof body !== 'object' ||
          !('action' in body) ||
          (body.action !== 'read' && body.action !== 'unread' && body.action !== 'seen')
        )
          return fail(400, 'INVALID_SESSION')
        return runtime.sessions.reading.mark(reading[1], body.action, cursorFrom(body, 0))
          ? send(res, 200, { ok: true })
          : fail(404, 'SESSION_NOT_FOUND')
      }
      const feed = /^\/api\/sessions\/([a-f0-9-]{36})\/events$/.exec(path)
      if (method === 'GET' && feed) {
        const session = runtime.sessions.get(feed[1])
        if (!session) return fail(404, 'SESSION_NOT_FOUND')
        const after = Number(
          req.headers['last-event-id'] ??
            new URL(req.url || '/', 'http://localhost').searchParams.get('after') ??
            0,
        )
        if (!Number.isSafeInteger(after) || after < 0 || after > session.cursor)
          return fail(400, 'INVALID_EVENT_CURSOR')
        return follow(runtime, feed[1], after, res, locale)
      }
      const files = /^\/api\/sessions\/([a-f0-9-]{36})\/(files|file|preview)$/.exec(path)
      const outputRoute =
        /^\/api\/sessions\/([a-f0-9-]{36})\/runs\/([a-f0-9-]{36})\/outputs\/([a-f0-9-]{36})$/.exec(path)
      if (method === 'GET' && outputRoute) {
        const [, session, run, ref] = outputRoute
        const record = runtime.sessions
          .get(session)
          ?.runs.find((r) => r.id === run)
          ?.events.find((e) => e.kind === 'result' && e.output?.id === ref)
        const outputs = runtime.sessions.outputs
        if (record?.kind !== 'result' || !record.output || !outputs)
          return fail(404, 'TOOL_HISTORY_NOT_FOUND')
        const original = record.output
        const image = new URL(req.url!, 'http://localhost').searchParams.get('image')
        const headers = {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'Cross-Origin-Resource-Policy': 'same-origin',
        }
        if (image !== null) {
          const index = Number(image)
          if (!Number.isSafeInteger(index) || index < 1 || index > original.images.length)
            return fail(400, 'TOOL_HISTORY_ARGUMENTS')
          const picture = outputs.image(original, index)
          res.writeHead(200, { ...headers, 'Content-Type': picture.mimeType })
          return res.end(Buffer.from(picture.data, 'base64'))
        }
        res.writeHead(200, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' })
        if (original.inline) return res.end(record.text)
        function* chunks() {
          let offset = 0
          while (offset < original.length) {
            let part = outputs!.text(original, offset, 32_768)
            if (offset + part.length < original.length && /[\uD800-\uDBFF]$/u.test(part))
              part = part.slice(0, -1)
            offset += part.length
            yield part
          }
        }
        await pipeline(Readable.from(chunks()), res)
        return
      }
      if (method === 'GET' && files) {
        const scope = runtime.fileScope(files[1])
        if (!scope) return fail(404, 'SESSION_NOT_FOUND')
        const query = new URL(req.url ?? '/', 'http://localhost').searchParams
        const location = query.get('path') ?? '.'
        if (files[2] === 'files') return send(res, 200, await listWorkspaceDirectory(scope, location))
        if (files[2] === 'preview')
          return send(
            res,
            200,
            await previewWorkspaceFile(
              scope,
              location,
              Number(query.get('offset') ?? 0),
              query.get('revision'),
            ),
          )
        await sendWorkspaceFile(
          res,
          scope,
          location,
          query.get('download') === '1',
          query.get('revision'),
          query.get('image') === '1',
        )
        return
      }
      const attachment = /^\/api\/attachments\/([a-f0-9-]{36})\/(preview|image)$/.exec(path)
      if (method === 'GET' && attachment && extensions.attachments) {
        if (attachment[2] === 'preview')
          return send(res, 200, await extensions.attachments.preview(attachment[1]))
        const { mime, bytes } = await extensions.attachments.image(attachment[1])
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          'Cross-Origin-Resource-Policy': 'same-origin',
        })
        return res.end(bytes)
      }
      if (method === 'POST' && path === '/api/attachments' && extensions.attachments) {
        if (
          req.headers['content-type'] !== 'application/octet-stream' ||
          typeof req.headers['x-lohu-filename'] !== 'string'
        )
          return fail(400, 'INVALID_ATTACHMENT')
        let filename: string
        try {
          filename = decodeURIComponent(req.headers['x-lohu-filename'])
        } catch {
          return fail(400, 'INVALID_ATTACHMENT')
        }
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > maxAttachmentBytes) return fail(413, 'INVALID_ATTACHMENT')
          chunks.push(chunk)
        }
        return send(res, 201, await extensions.attachments.save(filename, Buffer.concat(chunks)))
      }
      if (method === 'POST' && req.headers['content-type']?.split(';')[0] !== 'application/json')
        return fail(415, 'JSON_REQUIRED')
      if (method === 'POST' && path === '/api/schedules' && extensions.schedules) {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object') return fail(400, 'INVALID_SCHEDULE')
        if ('action' in input && 'id' in input && typeof input.id === 'string')
          return send(res, 200, extensions.schedules.change(input.id, input.action))
        if (!('model' in input)) return fail(400, 'WORK_MODEL_REQUIRED')
        const model = parseModelReference(input.model)
        if (!model || !settings?.active(model.provider)) return fail(400, 'WORK_MODEL_REQUIRED')
        return send(res, 201, extensions.schedules.create(input, input.model, workspaceFrom(input)))
      }
      if (method === 'POST' && path === '/api/context')
        return send(res, 200, await runtime.analyzeContext(await contextFrom(req)))
      if (method === 'POST' && path === '/api/computer-access' && runtime.computerAccess) {
        const input = await readJson(req).catch(() => undefined)
        if (
          !input ||
          typeof input !== 'object' ||
          !('access' in input) ||
          (input.access !== 'ask' && input.access !== 'full')
        )
          return fail(400, 'COMPUTER_ACCESS_INVALID')
        await runtime.setComputerAccess(input.access)
        return send(res, 200, { access: runtime.computerAccess })
      }
      if (method === 'POST' && path === '/api/work-access' && runtime.workAccess) {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object' || !('access' in input) || !isWorkAccess(input.access))
          return fail(400, 'WORK_ACCESS_INVALID')
        await runtime.setWorkAccess(input.access)
        return send(res, 200, { access: runtime.workAccess })
      }
      if (method === 'POST' && path === '/api/extensions/plugins' && extensions.plugins) {
        const input = await readJson(req).catch(() => undefined)
        const updated = await extensions.plugins.change(input)
        extensions.mcp?.controller.refresh()
        return send(res, 200, updated)
      }
      if (method === 'POST' && path === '/api/extensions/skills' && extensions.skills) {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object') return fail(400, 'INVALID_SKILL_SETTING')
        const workspaceId = workspaceFrom(input) ?? runtime.workspaces?.defaultId
        const workspace = workspaceId && runtime.workspaces?.get(workspaceId)
        if (!workspace) return fail(404, 'WORKSPACE_NOT_FOUND')
        return send(
          res,
          200,
          await extensions.skills.change(workspace, input, () =>
            workspace.parentId
              ? []
              : (runtime.workspaces?.list() ?? [])
                  .filter(({ parentId }) => parentId === workspace.id)
                  .map(({ id }) => id),
          ),
        )
      }
      if (
        method === 'POST' &&
        extensions.mcp &&
        (path === '/api/extensions/mcp' || path === '/api/extensions/mcp/test')
      ) {
        const input = await readJson(req).catch(() => undefined)
        const result = path.endsWith('/test')
          ? await extensions.mcp.test(input)
          : await extensions.mcp.change(input)
        return send(res, 200, result)
      }
      if (settings && method === 'POST' && path === '/api/model-settings/remove') {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object' || !('provider' in input))
          throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
        await settings.remove(input.provider)
        return send(res, 200, config(locale))
      }
      if (
        settings &&
        method === 'POST' &&
        (path === '/api/model-settings' || path === '/api/model-settings/test')
      ) {
        // A remote catalog can contain thousands of provider-qualified model IDs.
        const draft = await readJson(req, false, 1024 * 1024).catch(() => {
          throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
        })
        if (path === '/api/model-settings/test') {
          await settings.test(draft)
          return send(res, 200, { ok: true })
        }
        await settings.save(draft)
        return send(res, 200, config(locale))
      }
      const manageProject = /^\/api\/workspaces\/([a-f0-9-]{36})\/organize$/.exec(path)
      if (method === 'POST' && manageProject && runtime.workspaces?.organize) {
        const change = workspaceAction(await readJson(req).catch(() => undefined))
        return runtime.workspaces.organize(manageProject[1], change)
          ? send(res, 200, { ok: true })
          : fail(404, 'WORKSPACE_NOT_FOUND')
      }
      if (method === 'POST' && path === '/api/workspaces' && runtime.workspaces) {
        const value = await readJson(req).catch(() => undefined)
        if (
          !value ||
          typeof value !== 'object' ||
          !('directory' in value) ||
          typeof value.directory !== 'string' ||
          !value.directory.trim()
        )
          throw new WorkspaceError({ code: 'WORKSPACE_REQUIRED' })
        return send(res, 200, await runtime.workspaces.add(value.directory.trim()))
      }
      const importPlugin = path === '/api/extensions/plugins/pick' ? extensions.plugins : undefined
      const pickWorkspace = path === '/api/workspaces/pick' ? runtime.workspaces : undefined
      if (method === 'POST' && (importPlugin || pickWorkspace)) {
        const value = await readJson(req, true).catch(() => null)
        if (res.destroyed) return
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length)
          throw new WorkspaceError({ code: 'INVALID_WORKSPACE_REQUEST' })
        if (pickingWorkspace) return fail(409, 'WORKSPACE_PICK_BUSY')

        const controller = new AbortController()
        const abort = () => controller.abort()
        res.once('close', abort)
        pickingWorkspace = true
        try {
          const directory = await chooseDirectory(
            controller.signal,
            locale,
            importPlugin ? 'plugin' : 'workspace',
          )
          controller.signal.throwIfAborted()
          const result =
            directory === null
              ? null
              : importPlugin
                ? await importPlugin.change({ operation: 'import', directory })
                : await pickWorkspace!.add(directory)
          if (importPlugin && result) extensions.mcp?.controller.refresh()
          if (!controller.signal.aborted) return send(res, 200, result)
        } catch (error) {
          if (!controller.signal.aborted) throw error
        } finally {
          pickingWorkspace = false
          res.off('close', abort)
        }
        return
      }
      const queueRoute = /^\/api\/sessions\/([a-f0-9-]{36})\/queue\/([a-f0-9-]{36})$/.exec(path)
      if (method === 'POST' && queueRoute && runtime.queue) {
        const [, session, id] = queueRoute
        const input = await readJson(req).catch(() => undefined)
        if (!isId(session) || !isId(id) || !input || typeof input !== 'object' || !('action' in input))
          return fail(400, 'INVALID_RUN')
        if (input.action === 'add' && 'afterRun' in input && isId(input.afterRun)) {
          runtime.queue.add(session, input.afterRun, id, promptFrom(input))
        } else {
          if (
            !('revision' in input) ||
            typeof input.revision !== 'number' ||
            !Number.isSafeInteger(input.revision) ||
            input.revision < 1
          )
            return fail(400, 'INVALID_RUN')
          const claim = { id, revision: input.revision }
          if (input.action === 'remove') runtime.queue.change(session, claim, { action: 'remove' })
          else if (input.action === 'edit')
            runtime.queue.change(session, claim, { action: 'edit', prompt: promptFrom(input).prompt })
          else if (input.action === 'retry')
            runtime.queue.change(session, claim, { action: 'retry', ...modelFrom(input) })
          else if (input.action === 'steer' && 'runId' in input && isId(input.runId))
            runtime.queue.change(session, claim, { action: 'steer', runId: input.runId })
          else return fail(400, 'INVALID_RUN')
        }
        return send(res, 200, { ok: true })
      }
      const historyRoute = /^\/api\/sessions\/([a-f0-9-]{36})\/history$/.exec(path)
      const operatorSearch = path === '/api/session-search' && runtime.sessionSearch
      if (method === 'POST' && (operatorSearch || (historyRoute && runtime.projectHistory))) {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object' || Array.isArray(input))
          return fail(400, 'TOOL_HISTORY_ARGUMENTS')
        const workspaceId = operatorSearch && 'workspaceId' in input ? input.workspaceId : undefined
        if (workspaceId !== undefined && workspaceId !== 'ungrouped' && !isId(workspaceId))
          return fail(400, 'TOOL_HISTORY_ARGUMENTS')
        const history = operatorSearch
          ? operatorSearch(workspaceId)
          : historyRoute && runtime.projectHistory?.(historyRoute[1])
        if (!history) return fail(404, 'SESSION_NOT_FOUND')
        if ('query' in input && typeof input.query === 'string') {
          const skip = 'skip' in input ? input.skip : 0
          if (typeof skip !== 'number' || (operatorSearch && !input.query.trim()))
            return fail(400, 'TOOL_HISTORY_ARGUMENTS')
          const controller = new AbortController()
          const abort = () => controller.abort()
          res.on('close', abort)
          try {
            const result = await history.search(input.query, skip, controller.signal)
            if (!res.destroyed) return send(res, 200, result)
          } finally {
            res.off('close', abort)
          }
          return
        }
        if (
          'session_id' in input &&
          isId(input.session_id) &&
          'run_id' in input &&
          isId(input.run_id) &&
          'event' in input &&
          typeof input.event === 'number'
        ) {
          const offset = 'offset' in input ? input.offset : 0
          if (typeof offset === 'number')
            return send(res, 200, history.read(input.session_id, input.run_id, input.event, offset))
        }
        return fail(400, 'TOOL_HISTORY_ARGUMENTS')
      }
      const reference = /^\/api\/sessions\/([a-f0-9-]{36})\/reference$/.exec(path)
      if (method === 'POST' && reference && extensions.attachments) {
        const session = runtime.sessions.get(reference[1])
        if (!session) return fail(404, 'SESSION_NOT_FOUND')
        return send(res, 201, await extensions.attachments.reference(session))
      }
      if (method === 'POST' && path === '/api/sessions') {
        const value = await readJson(req, true).catch(() => undefined)
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new WorkspaceError({ code: 'INVALID_SESSION' })
        const workspace = workspaceFrom(value)
        checkDraftWorkspace(workspace)
        const access = 'chatAccess' in value ? value.chatAccess : undefined
        if (access !== undefined && (!runtime.supportsSessionChatAccess || !isChatAccess(access)))
          return fail(400, 'CHAT_ACCESS_INVALID')
        return send(res, 201, { id: runtime.createSession(workspace, access) })
      }
      if (method === 'POST' && path === '/api/work') {
        const request = await directWorkFrom(req)
        checkDraftWorkspace(request.workspaceId, request.taskId)
        const job = runtime.createWork(request)
        job.done.catch((error) => console.error('Work 记录写入失败', error))
        return send(res, 202, { sessionId: request.taskId, id: job.id })
      }
      const branch = /^\/api\/sessions\/([a-f0-9-]{36})\/runs\/([a-f0-9-]{36})\/branch$/.exec(path)
      if (method === 'POST' && branch && runtime.sessions.forkChat) {
        const body = await readJson(req)
        if (
          !body ||
          typeof body !== 'object' ||
          !('id' in body) ||
          !isId(body.id) ||
          !('kind' in body) ||
          (body.kind !== 'branch' && body.kind !== 'side')
        )
          return fail(400, 'CHAT_BRANCH_INVALID')
        runtime.sessions.forkChat({ sessionId: branch[1], runId: branch[2], kind: body.kind }, body.id)
        return send(res, 201, { id: body.id })
      }
      const handoff = /^\/api\/sessions\/([a-f0-9-]{36})\/work$/.exec(path)
      if (method === 'POST' && handoff) {
        const request = await workFrom(req)
        const job = runtime.startWork(handoff[1], request)
        job.done.catch((error) => console.error('Work 记录写入失败', error))
        return send(res, 202, { sessionId: request.taskId, id: job.id })
      }
      const match =
        /^\/api\/sessions\/([a-f0-9-]{36})(?:\/(runs)(?:\/([a-f0-9-]{36})\/(cancel|resume|end|edit|follow-up))?)?$/.exec(
          path,
        )
      const approval = /^\/api\/sessions\/([a-f0-9-]{36})\/approvals\/([a-f0-9-]{36})$/.exec(path)
      const taskPermissions = /^\/api\/sessions\/([a-f0-9-]{36})\/work-permissions$/.exec(path)
      const compact = /^\/api\/sessions\/([a-f0-9-]{36})\/compact$/.exec(path)
      if (method === 'POST' && compact) {
        if (!runtime.sessions.get(compact[1])) return fail(404, 'SESSION_NOT_FOUND')
        const value = await readJson(req, true).catch(() => undefined)
        if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400, 'INVALID_RUN')
        const { model } = modelFrom(value as Record<string, unknown>)
        return send(res, 200, runtime.compact(compact[1], model))
      }
      const goalRoute = /^\/api\/sessions\/([a-f0-9-]{36})\/goal$/.exec(path)
      if (method === 'POST' && goalRoute) {
        const value = await readJson(req).catch(() => null)
        if (
          !value ||
          typeof value !== 'object' ||
          !('expected' in value) ||
          !(value.expected === null || isId(value.expected)) ||
          !('action' in value)
        )
          return fail(400, 'WORK_GOAL_INVALID')
        const action = value.action
        let change: GoalAction
        if (action === 'save' && 'settings' in value && validGoalSettings(value.settings))
          change = { action, settings: value.settings }
        else if (action === 'pause' || action === 'resume' || action === 'complete' || action === 'clear')
          change = { action }
        else return fail(400, 'WORK_GOAL_INVALID')
        runtime.updateGoal(goalRoute[1], value.expected, change)
        return send(res, 200, { ok: true })
      }
      const workItem = /^\/api\/sessions\/([a-f0-9-]{36})\/workflow\/([a-f0-9-]{36})$/.exec(path)
      if (method === 'POST' && workItem) {
        const input = await readJson(req)
        if (!input || typeof input !== 'object' || !('action' in input)) return fail(400, 'WORK_FLOW_INVALID')
        const { action } = input
        const text = 'text' in input ? input.text : undefined
        if (
          (action !== 'answer' && action !== 'skip' && action !== 'approve' && action !== 'revise') ||
          (text !== undefined && typeof text !== 'string')
        )
          return fail(400, 'WORK_FLOW_INVALID')
        return runtime.answerWorkItem(workItem[1], workItem[2], { action, text })
          ? send(res, 200, { ok: true })
          : fail(409, 'WORK_DECISION_STALE')
      }
      const chatAccess = /^\/api\/sessions\/([a-f0-9-]{36})\/chat-access$/.exec(path)
      if (chatAccess && runtime.supportsSessionChatAccess) {
        const id = chatAccess[1]
        const access = runtime.sessions.chatAccess?.get(id)
        if (!access) return fail(404, 'SESSION_NOT_FOUND')
        if (method === 'GET') return send(res, 200, { access })
        if (method === 'POST') {
          const input = await readJson(req).catch(() => undefined)
          if (
            !input ||
            typeof input !== 'object' ||
            !('access' in input) ||
            !isChatAccess(input.access) ||
            !('expected' in input) ||
            !isChatAccess(input.expected) ||
            Object.keys(input).length !== 2
          )
            return fail(400, 'CHAT_ACCESS_INVALID')
          return runtime.setSessionChatAccess(id, input.access, input.expected)
            ? send(res, 200, { access: input.access })
            : fail(409, 'CHAT_ACCESS_STALE')
        }
      }
      if (taskPermissions && runtime.supportsSessionWorkPermissions) {
        const id = taskPermissions[1]
        const policy = runtime.sessions.workPermissions?.get(id)
        if (!policy) return fail(404, 'SESSION_NOT_FOUND')
        if (method === 'GET') return send(res, 200, policy)
        if (method === 'POST') {
          const input = await readJson(req).catch(() => undefined)
          if (
            !input ||
            typeof input !== 'object' ||
            !('permissions' in input) ||
            !isWorkPermissions(input.permissions)
          )
            return fail(400, 'WORK_ACCESS_INVALID')
          const expected = 'expected' in input ? input.expected : undefined
          if (expected !== undefined && !isWorkPermissions(expected)) return fail(400, 'WORK_ACCESS_INVALID')
          const saved = runtime.setSessionWorkPermissions(id, input.permissions, expected)
          return saved
            ? send(res, 200, runtime.sessions.workPermissions?.get(id))
            : fail(409, 'WORK_PERMISSIONS_STALE')
        }
      }
      if (method === 'POST' && approval) {
        const input = await readJson(req).catch(() => undefined)
        if (!input || typeof input !== 'object' || !('allow' in input) || typeof input.allow !== 'boolean')
          return fail(400, 'TOOL_APPROVAL_INVALID')
        const always = 'always' in input ? input.always : false
        if (typeof always !== 'boolean' || (always && !input.allow)) return fail(400, 'TOOL_APPROVAL_INVALID')
        const decided = always
          ? await runtime.allowDesktopAlways(approval[1], approval[2])
          : runtime.decideApproval(approval[1], approval[2], input.allow)
        return decided ? send(res, 200, { ok: true }) : fail(409, 'TOOL_APPROVAL_STALE')
      }
      if (match) {
        const [, id, action, runId, runAction] = match
        const session = runtime.sessions.get(id)
        if (!session) return fail(404, 'SESSION_NOT_FOUND')
        if (method === 'GET' && !action) {
          const at = new URL(req.url!, 'http://localhost').searchParams.get('atRun')
          const linked =
            at && isId(at) && !session.runs.some((r) => r.id === at) && runtime.sessions.getRun?.(id, at)
          return send(res, 200, {
            ...session,
            ...(linked && {
              linkedRun: {
                ...linked,
                events: linked.events.map((event) => ({ ...event, text: eventText(event, locale) })),
              },
            }),
            runs: session.runs.map((run) => ({
              ...run,
              events: run.events.map((event) => ({ ...event, text: eventText(event, locale) })),
            })),
          })
        }
        if (method === 'POST' && action === 'runs' && !runId) {
          const { prompt, model, reasoningEffort } = await runFrom(req)
          const job = runtime.start(id, prompt, model, { reasoningEffort })
          job.done.catch((error) => console.error('会话写入失败', error))
          return send(res, 202, { id: job.id })
        }
        if (method === 'POST' && runAction === 'follow-up') {
          const value = await readJson(req).catch(() => undefined)
          if (
            !value ||
            typeof value !== 'object' ||
            !('messageId' in value) ||
            typeof value.messageId !== 'string' ||
            !/^[a-f0-9-]{36}$/.test(value.messageId)
          )
            return fail(400, 'INVALID_RUN')
          return runtime.followUp(id, runId, value.messageId, promptFrom(value).prompt)
            ? send(res, 202, { id: runId })
            : fail(409, 'FOLLOW_UP_STALE')
        }
        if (method === 'POST' && runAction === 'edit') {
          const request = await chatEditFrom(req)
          const job = runtime.editChat(id, runId, request)
          job.done.catch((error) => console.error('会话写入失败', error))
          return send(res, 202, { id: job.id })
        }
        if (method === 'POST' && runAction === 'resume') {
          const job = runtime.resumeWork(id, runId, await checkpointCursor(req))
          job.done.catch((error) => console.error('会话写入失败', error))
          return send(res, 202, { id: job.id })
        }
        if (method === 'POST' && runAction === 'end') {
          if (!runtime.endPausedWork(id, runId, await checkpointCursor(req)))
            return fail(409, 'WORK_NOT_PAUSED')
          return send(res, 202, { id: runId })
        }
        if (method === 'POST' && runAction === 'cancel') {
          const active = session.runs.find((run) => run.id === runId && run.status === 'running')
          if (!active || !runtime.cancel(active.id)) return fail(409, 'RUN_NOT_ACTIVE')
          return send(res, 202, { id: active.id })
        }
      }
      const publicAssetMime =
        path === '/' ? 'text/html' : path === '/favicon.svg' ? 'image/svg+xml' : undefined
      const pdfResource =
        path === '/assets/pdf/LICENSE' ||
        /^\/assets\/pdf\/(?:cmaps|standard_fonts|wasm|iccs)\/(?:[a-zA-Z0-9_.-]+\.(?:bcmap|ttf|pfb|wasm|icc|js)|LICENSE[\w-]*)$/.test(
          path,
        )
      if (
        method === 'GET' &&
        (pdfResource || publicAssetMime || /^\/assets\/[a-zA-Z0-9_.-]+\.(m?js|css)$/.test(path))
      ) {
        const file = await readFile(join(assets, path === '/' ? 'index.html' : path.slice(1))).catch(
          () => undefined,
        )
        if (!file) return fail(404, 'ASSETS_NOT_FOUND')
        const mime =
          publicAssetMime ??
          (/\.m?js$/.test(path)
            ? 'text/javascript'
            : path.endsWith('.css')
              ? 'text/css'
              : path.endsWith('.wasm')
                ? 'application/wasm'
                : 'application/octet-stream')
        res.writeHead(200, {
          'Content-Type': mime.startsWith('text/') ? mime + '; charset=utf-8' : mime,
          'X-Content-Type-Options': 'nosniff',
        })
        return res.end(file)
      }
      return fail(404, 'NOT_FOUND')
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        res.destroy()
        return
      }
      if (error instanceof FolderPickerError) return sendError(error.status, error)
      if (error instanceof SessionBusy || error instanceof ModelUnavailable) return sendError(409, error)
      if (error instanceof ModelSettingsError || error instanceof WorkspaceError) return sendError(400, error)
      if (error instanceof LocalizedError) return sendError(400, error)
      console.error('请求处理失败', error)
      return fail(500, 'INTERNAL_ERROR')
    }
  })
}
