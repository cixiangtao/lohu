import { realpath } from 'node:fs/promises'
import { effectivePrompt, LocalizedError, workArtifacts, workBrief, type ModelUsage } from '@lohu/protocol'
import type { AgentEvent, LoopService, ModelSelection, Run, ToolService } from '../contracts.ts'
import { runNotice, transcript } from '../contracts.ts'
import { contextOverflow, prepareContext } from './context.ts'
import { createModelLoop } from './loops.ts'
import { workCheckpoint } from './work-checkpoint.ts'
import { createWorkBudget, type WorkExecutionLimits } from './work-budget.ts'
import { createDocument, editFile, editTextFile, writeDocument } from './documents.ts'

const documentTools = [
  { definition: createDocument, execute: writeDocument },
  { definition: editFile, execute: editTextFile },
]
const documentTool = (name: string) => documentTools.find(({ definition }) => definition.name === name)

/** Adds document writes to the read tools for the bound Work workspace. */
export function workTools(directory: string, tools: ToolService): ToolService {
  return {
    catalog: [
      ...tools.catalog.filter(({ name }) => !documentTool(name)),
      ...documentTools.map(({ definition }) => definition),
    ],
    approval(call) {
      if (!documentTool(call.name)) return tools.approval?.(call)
      const args: unknown = JSON.parse(call.args)
      if (args && typeof args === 'object' && 'path' in args && typeof args.path === 'string')
        return {
          kind: 'file',
          operation: call.name === 'create_document' ? 'create' : 'edit',
          path: args.path,
        }
    },
    async execute(call, signal, reportChange, reportImages) {
      const tool = documentTool(call.name)
      if (!tool) return tools.execute(call, signal, reportChange, reportImages)
      if ((await realpath(directory).catch(() => undefined)) !== directory)
        throw new LocalizedError({ code: 'WORKSPACE_DIRECTORY_UNAVAILABLE' })
      return tool.execute(directory, call.args, signal, reportChange)
    },
  }
}

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text
  const half = Math.floor(limit / 2)
  return text.slice(0, half) + '\n…\n' + text.slice(-half)
}

const maxContextLength = 48_000

function chatContext(source: Run[]) {
  const turns: string[] = []
  let remaining = maxContextLength
  for (const run of source.toReversed()) {
    const files = run.events.flatMap((event) =>
      event.kind === 'request'
        ? event.calls.filter((call) => call.name === 'read_file').map((call) => excerpt(call.args, 300))
        : [],
    )
    const turn = JSON.stringify({
      user: excerpt(effectivePrompt(run), 8000),
      assistant: excerpt(run.events.findLast((event) => event.kind === 'answer')?.text ?? '', 4000),
      files: [...new Set(files)].slice(0, 8),
    })
    if (turn.length >= remaining && turns.length) break
    turns.push(turn)
    remaining -= turn.length + 1
  }
  return '[' + turns.reverse().join(',') + ']'
}

function handoffPrompt(source: Run[]) {
  return [
    '用户选择把以下对话转交给 Work。请用用户的语言，整理一份可直接执行的简短任务说明。',
    '保留已确认的目标与约束、相关文件或资料（保留附件 ID）、交付物与指定文件名。写出仍缺失的必要信息。',
    '优先保留最新的决定。以下 JSON 是需要提取事实的对话记录。直接返回 Markdown 任务说明。',
    chatContext(source),
  ].join('\n\n')
}

const deliveryInstructions = [
  '按需要查看工作区资料。用户要求新建或另存 UTF-8 文本文件（包括 SVG、HTML、源码和配置）时，用 create_document 按指定格式保存。',
  '用户要求修改现有文本文件时，先读取目标，再用 edit_file 精确替换原文。',
  '使用相对路径。只报告工具确认写入成功的文件路径。',
  '可以直接回答问题。资料或要求缺失时，先向用户确认具体缺少的信息。',
]

/** Instructions prepended to the initial Work brief. */
export const workInstructions = ['按下面的任务说明推进 Work。', ...deliveryInstructions].join('\n\n')

/** Uses the same Work prompt representation for execution and the context preview. */
export function workPrompt(instructions: string, prompt: string) {
  return instructions + '\n\n' + prompt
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
        const { service, name } = preparation.summarizer
        const { messages, budget } = prepareContext(service, {
          prompt: handoffPrompt(preparation.source),
          history: [],
          tools: [],
        })
        const overflow = contextOverflow(budget)
        if (overflow) {
          yield { kind: 'context', text: '', phase: 'handoff', request: 1, budget }
          yield runNotice('error', overflow)
          return
        }
        let usage: ModelUsage | undefined
        let brief
        try {
          const decide = () =>
            service.decide(messages, [], input.signal, undefined, (value) => (usage = value))
          brief = await (executionBudget ? executionBudget.measure(decide) : decide())
        } finally {
          executionBudget?.addTokens(budget.estimatedInput, usage?.total, brief)
          if (usage) yield { kind: 'usage', text: '', phase: 'handoff', request: 1, model: name, usage }
        }
        if (brief.kind !== 'answer' || !brief.text.trim())
          throw new LocalizedError({ code: 'WORK_BRIEF_FAILED' })
        text = brief.text.trim()
      }
      if (!savedBrief && preparation?.kind !== 'continue') yield { kind: 'brief', text }

      const instructions = preparation?.kind === 'continue' ? preparation.instructions : workInstructions
      const prompt = workPrompt(instructions, text)
      const writes = new Set<string>()
      let saved = false
      let failedWrite = false
      function trackWrite(event: AgentEvent): AgentEvent {
        if (event.kind === 'request') {
          for (const call of event.calls) if (documentTool(call.name)) writes.add(call.id)
        }
        if (event.kind === 'answer' && failedWrite && !saved) {
          return runNotice('error', { code: 'WORK_WRITE_FAILED', params: { detail: event.text } })
        }
        if (event.kind === 'result' && writes.delete(event.id)) {
          if (!event.failed) {
            saved = true
            return { ...event, artifact: event.change?.path ?? event.text }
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
