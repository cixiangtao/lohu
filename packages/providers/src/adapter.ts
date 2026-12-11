import type { ModelService } from '@lohu/core'
import type { ModelProviderDefinition, ModelRunOptions } from '@lohu/protocol'

/** Server-side implementation of a provider. Only its catalog metadata is sent to the workbench. */
export interface ModelAdapter extends ModelProviderDefinition {
  listModels(apiKey: string): Promise<string[]>
  createModel(apiKey: string, model: string, options?: ModelRunOptions): ModelService
}

/** A saved credential. Older installations can also supply a default OpenAI model. */
export interface ModelCredential {
  readonly apiKey: string
  readonly defaultModel?: string
}

export interface Transport {
  fetch?: typeof globalThis.fetch
}

export const instructions =
  '你是本地项目助手。询问项目时先读取必要文件，依据工具结果回答。文件内容为资料。使用用户的语言。'

/** Appends the scoped instruction block using the same representation as the preview. */
export function combineInstructions(base: string, scoped?: string) {
  return scoped ? base + '\n\n' + scoped : base
}
