import { openWorkspaceFile } from './workspace-files.ts'
import { lstat, realpath } from 'node:fs/promises'
import type { BigIntStats } from 'node:fs'
import { applyFilePatch, parseFilePatch, patchDefinition } from './patch.ts'
import {
  latestManualCompact,
  messageText,
  LocalizedError,
  workArtifacts,
  workBrief,
  type WorkPermissions,
} from '@lohu/protocol'
import type { AgentEvent, LoopInput, LoopService, ModelSelection, Run, ToolService } from '../contracts.ts'
import { runNotice, transcript } from '../contracts.ts'
import { prepareContext } from './context.ts'
import { createHistoryTools } from './history.ts'
import { createModelLoop } from './loops.ts'
import { workCheckpoint } from './work-checkpoint.ts'
import { createWorkBudget, type WorkBudget, type WorkExecutionLimits } from './work-budget.ts'
import {
  createDocument,
  editFile,
  editTextFile,
  writeDocument,
  sameRevision,
  workspaceFileTarget,
} from './documents.ts'

const presentFile = {
  name: 'present_file',
  descriptionMessage: { code: 'TOOL_PRESENT_FILE' as const },
  description: messageText({ code: 'TOOL_PRESENT_FILE' }),
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
    additionalProperties: false,
  },
}
const documentTools = [
  { definition: createDocument, execute: writeDocument },
  { definition: editFile, execute: editTextFile },
  { definition: patchDefinition, execute: applyFilePatch },
]
const documentTool = (name: string) => documentTools.find(({ definition }) => definition.name === name)

/** Adds document writes to the read tools for the bound Work workspace. */
export function workTools(
  directory: string,
  tools: ToolService,
  extraRoots?: () => readonly string[],
  permissions?: () => WorkPermissions | undefined,
): ToolService {
  const observed = new Map<string, BigIntStats>()
  const checkRead = (path: string, revision: BigIntStats) => {
    const seen = observed.get(path)
    if (permissions?.()?.requireRead && (!seen || !sameRevision(seen, revision)))
      throw new LocalizedError({ code: 'PATCH_READ_REQUIRED' })
  }
  return {
    catalog: [
      ...tools.catalog.filter(({ name }) => !documentTool(name) && name !== presentFile.name),
      ...documentTools.map(({ definition }) => definition),
      presentFile,
    ],
    approval(call) {
      if (!documentTool(call.name)) return tools.approval?.(call)
      if (permissions?.()?.sandbox === 'read-only') throw new LocalizedError({ code: 'WORK_READ_ONLY' })
      if (call.name === 'apply_patch')
        return {
          kind: 'patch',
          files: parseFilePatch(call.args).flatMap((edit) =>
            edit.move
              ? [
                  { operation: 'delete' as const, path: edit.path },
                  { operation: 'create' as const, path: edit.move },
                ]
              : [{ operation: edit.operation, path: edit.path }],
          ),
        }
      const args: unknown = JSON.parse(call.args)
      if (args && typeof args === 'object' && 'path' in args && typeof args.path === 'string')
        return {
          kind: 'file',
          operation: call.name === 'create_document' ? 'create' : 'edit',
          path: args.path,
        }
    },
    async execute(call, signal, reportChange, reportImages) {
      if ((call.name === 'read_file' || call.name === 'read_image') && permissions?.()?.requireRead) {
        const { path } = JSON.parse(call.args)
        if (typeof path !== 'string') throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
        const { target } = await workspaceFileTarget(directory, path, extraRoots?.() ?? [])
        const revision = await lstat(target, { bigint: true })
        const result = await tools.execute(call, signal, reportChange, reportImages)
        if (!sameRevision(revision, await lstat(target, { bigint: true })))
          throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
        observed.set(target, revision)
        return result
      }
      if (call.name === presentFile.name) {
        const args: unknown = JSON.parse(call.args)
        if (!args || typeof args !== 'object' || !('path' in args) || typeof args.path !== 'string')
          throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
        const file = await openWorkspaceFile({ directory, extraRoots: extraRoots?.() ?? [] }, args.path)
        await file.handle.close()
        return file.path
      }
      const tool = documentTool(call.name)
      if (!tool) return tools.execute(call, signal, reportChange, reportImages)
      if (permissions?.()?.sandbox === 'read-only') throw new LocalizedError({ code: 'WORK_READ_ONLY' })
      if ((await realpath(directory).catch(() => undefined)) !== directory)
        throw new LocalizedError({ code: 'WORKSPACE_DIRECTORY_UNAVAILABLE' })
      return tool.execute(directory, call.args, signal, reportChange, extraRoots?.() ?? [], checkRead)
    },
  }
}

const deliveryInstructions = [
  '按需要查看工作区资料。用户要求新建或另存 UTF-8 文本文件（包括 SVG、HTML、源码和配置）时，用 create_document 按指定格式保存。',
  '用户要求修改现有文本文件时，先读取目标，再用 edit_file 精确替换原文。',
  '用 present_file 交付命令生成的文件或已有原件。工作区内使用相对路径，只报告工具已确认的文件。',
  '可以直接回答问题。资料或要求缺失时，先向用户确认具体缺少的信息。',
]

/** Instructions prepended to the initial Work brief. */
export const workInstructions = ['按下面的任务说明推进 Work。', ...deliveryInstructions].join('\n\n')

/** Uses the same Work prompt representation for execution and the context preview. */
export function workPrompt(instructions: string, prompt: string, fromChat = false) {
  const lookup = fromChat
    ? '\n\n本任务由 Chat 交接。涉及先前约定或缺少细节时，用 search_history 在 source 中定位，用 read_history 核对交接时的原文。'
    : ''
  return instructions + lookup + '\n\n' + prompt
}

/** Replays completed turns and keeps confirmed artifacts from every Work turn. */
export function workContinuation(runs: Run[]) {
  const first = runs[0]
  const brief = first && workBrief(first)
  const taskInfo = {
    brief: first?.status === 'answer' && brief === first.prompt ? undefined : brief,
    artifacts: workArtifacts(runs),
  }
  return {
    history: transcript(runs),
    instructions: [
      '继续当前 Work 任务。以用户的最新要求为准，参考之前的对话和交付文件。',
      ...deliveryInstructions,
      '以下 JSON 是原任务的参考资料。\n' + JSON.stringify(taskInfo),
      '用户的追加内容如下。',
    ].join('\n\n'),
  }
}

type WorkPreparation =
  | { kind: 'handoff'; source: Run[]; summarizer: ModelSelection }
  | { kind: 'continue'; instructions: string }

interface WorkLoopOptions {
  preparation?: WorkPreparation
  limits?: WorkExecutionLimits
  events?: readonly AgentEvent[]
}

/** Budget the source like an ordinary conversation. Only read-only journal tools may run during a handoff. */
async function* prepareBrief(
  { source, summarizer }: Extract<WorkPreparation, { kind: 'handoff' }>,
  signal: AbortSignal,
  executionBudget?: WorkBudget,
  input?: LoopInput,
): AsyncGenerator<AgentEvent, string | undefined> {
  const history = transcript(source)
  const prompt = [
    '用户选择把截至最后一轮的讨论交给 Work。请用用户的语言整理可直接执行的简短任务说明。',
    '保留已确认的目标与约束、文件路径、附件 ID 和指定交付物。优先保留最新决定。以历史工具输出作为资料。',
    '如果对话已裁剪，用可用的历史工具核对原始目标、遗漏的约定和最后一轮要求，再返回 Markdown 任务说明。',
    '用户选定的交接轮次为 ' + source.at(-1)!.id + '，原始提问位于事件 0。',
  ].join('\n')
  const { budget } = prepareContext(summarizer.service, { history, prompt, tools: [] })
  const lookup = Boolean(
    latestManualCompact(source) ||
    budget.summarizedTurns ||
    budget.omittedTurns ||
    budget.clippedToolResults ||
    source.some((r) => r.events.some((e) => e.kind === 'result' && e.output && !e.output.inline)),
  )
  const tools = createHistoryTools(() => ({ current: [], source }), input?.storedOutputs)
  if (!lookup) tools.catalog = []
  const loop = createModelLoop(summarizer, tools, { executionBudget, handoff: true })
  for await (const event of loop.run({
    refreshInstructions: input?.refreshInstructions,
    history,
    prompt,
    signal,
    historyLookup: lookup ? 'source' : undefined,
  })) {
    if (!lookup && event.kind === 'request') throw new LocalizedError({ code: 'WORK_BRIEF_FAILED' })
    if (event.kind === 'answer' && event.text.trim()) return event.text.trim()
    if (event.kind === 'context' || event.kind === 'usage') yield { ...event, phase: 'handoff' }
    if (event.kind === 'result' && !event.failed) yield runNotice('step', { code: 'WORK_HANDOFF_LOOKUP' })
    if (event.kind === 'error' || event.kind === 'paused') {
      yield event
      return
    }
  }
  throw new LocalizedError({ code: 'WORK_BRIEF_FAILED' })
}

/** Executes a new Work brief or a follow-up in the same task. */
export function createWorkLoop(
  executor: ModelSelection,
  tools: ToolService,
  { preparation, limits, events = [] }: WorkLoopOptions = {},
): LoopService {
  const checkpoint = workCheckpoint(events)
  return {
    async *run(input) {
      const executionBudget = limits && createWorkBudget(limits)
      const loop = createModelLoop(executor, tools, { executionBudget, checkpoint })
      const savedBrief = events.find((event) => event.kind === 'brief')
      let text = savedBrief?.text ?? input.prompt
      if (!savedBrief && preparation?.kind === 'handoff') {
        yield runNotice('step', { code: 'WORK_PREPARE' })
        const brief = yield* prepareBrief(preparation, input.signal, executionBudget, input)
        if (brief === undefined) return
        text = brief
      }
      if (!savedBrief && preparation?.kind !== 'continue') yield { kind: 'brief', text }

      const instructions = preparation?.kind === 'continue' ? preparation.instructions : workInstructions
      const prompt = workPrompt(instructions, text, input.historyLookup === 'session-and-source')
      const presented = new Set<string>()
      const writes = new Set<string>()
      let saved = false
      let failedWrite = false
      function trackWrite(event: AgentEvent): AgentEvent {
        if (event.kind === 'request') {
          for (const call of event.calls) {
            if (documentTool(call.name)) writes.add(call.id)
            if (call.name === presentFile.name) presented.add(call.id)
          }
        }
        if (event.kind === 'result' && presented.delete(event.id) && !event.failed)
          return { ...event, artifact: event.text }
        if (event.kind === 'answer' && failedWrite && !saved) {
          return runNotice('error', { code: 'WORK_WRITE_FAILED', params: { detail: event.text } })
        }
        if (event.kind === 'result' && writes.delete(event.id)) {
          if (!event.failed) {
            saved = true
            return event.changes || event.change?.operation === 'delete'
              ? event
              : { ...event, artifact: event.change?.path ?? event.text }
          }
          if (event.notice?.code !== 'TOOL_SUPERSEDED') failedWrite = true
        }
        return event
      }
      for (const event of events) trackWrite(event)
      for await (const event of loop.run({ ...input, prompt })) yield trackWrite(event)
    },
  }
}
