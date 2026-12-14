import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Mode } from '@lohu/core'

export interface McpServer {
  name: string
  description: string
  modes: readonly Mode[]
  chatReadOnlyTools?: readonly string[]
  enabled?: boolean
  source?: string
  validateLaunch?: () => Promise<void>
  transport:
    | { command: string; args: string[]; cwd: string; env?: Record<string, string> }
    | { url: URL; headers?: Record<string, string> }
}

export const mcpName = /^[\w-]{1,64}$/

export function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function strings(value: unknown) {
  const record = objectOf(value)
  if (!record || !Object.values(record).every((item) => typeof item === 'string'))
    throw new Error('属性必须是一组字符串键值对')
  return record as Record<string, string>
}

function transport(entry: Record<string, unknown>, directory: string): McpServer['transport'] {
  if (typeof entry.url === 'string' && entry.command === undefined) {
    if (entry.type !== undefined && entry.type !== 'streamable-http')
      throw new Error('HTTP 服务的类型必须是 streamable-http')
    const url = URL.parse(entry.url)
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('请填写有效的 HTTP 地址')
    return { url, headers: entry.headers === undefined ? undefined : strings(entry.headers) }
  }
  if (
    typeof entry.command !== 'string' ||
    !entry.command.trim() ||
    entry.url !== undefined ||
    (entry.type !== undefined && entry.type !== 'stdio')
  )
    throw new Error('请配置一个 stdio 启动命令或 Streamable HTTP 地址')
  const args = entry.args ?? []
  if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === 'string'))
    throw new Error('args 必须是字符串数组')
  if (entry.cwd !== undefined && typeof entry.cwd !== 'string') throw new Error('cwd 必须是目录路径')
  return {
    command: entry.command,
    args,
    cwd: resolve(directory, entry.cwd ?? '.'),
    env: entry.env === undefined ? undefined : strings(entry.env),
  }
}

/** Exact tool names come from local operator settings, never a portable plugin manifest. */
export function chatToolNames(value: unknown): string[] {
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    !value.every((name): name is string => typeof name === 'string' && !!name.trim())
  )
    return []
  return [...new Set(value)]
}

/** Parses one connection from local configuration, including disabled entries for settings. */
export function parseMcpServer(name: string, value: unknown, directory: string): McpServer {
  const entry = objectOf(value)
  if (!mcpName.test(name) || !entry) throw new Error('MCP 服务名称或配置格式无效。')
  const modes: unknown = entry.modes ?? ['work']
  if (!Array.isArray(modes) || !modes.length || !modes.every((mode) => mode === 'chat' || mode === 'work'))
    throw new Error(`MCP 服务 ${name} 的 modes 只接受 chat 和 work。`)
  return {
    name,
    description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 240) : '',
    modes: [...new Set(modes as Mode[])],
    chatReadOnlyTools: chatToolNames(entry.chatReadOnlyTools),
    enabled: entry.enabled !== false,
    transport: transport(entry, directory),
  }
}

/** Reads MCP configuration without including file content in errors. */
export async function readMcpConfig(
  path: string,
  required: boolean,
): Promise<Record<string, unknown> & { mcpServers: Record<string, unknown> }> {
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (!required && error.code === 'ENOENT') return undefined
    throw new Error('无法读取 Lohu MCP 配置。')
  })
  if (text === undefined) return { mcpServers: {} as Record<string, unknown> }
  let document
  try {
    document = objectOf(JSON.parse(text))
  } catch {
    // A JSON parser error can include configuration values.
  }
  const entries = objectOf(document?.mcpServers)
  if (!entries) throw new Error('MCP 配置需要一个 mcpServers 对象。')
  return { ...document, mcpServers: entries }
}

/** Loads active MCP connections supplied by the local Lohu operator. */
export async function loadMcpConfig(path: string, required: boolean) {
  const { mcpServers: entries } = await readMcpConfig(path, required)
  const servers: McpServer[] = []
  for (const [name, value] of Object.entries(entries)) {
    const entry = objectOf(value)
    if (!mcpName.test(name) || !entry) throw new Error('MCP 服务名称或配置格式无效。')
    if (entry.enabled === false) continue
    try {
      servers.push(parseMcpServer(name, entry, dirname(path)))
    } catch (error) {
      throw new Error(`MCP 服务 ${name} 配置无效。`, { cause: error })
    }
  }
  return servers
}
