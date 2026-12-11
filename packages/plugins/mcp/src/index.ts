import { LocalizedError, messageText, type McpCatalogTool, type MessageReference } from '@lohu/protocol'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ToolListChangedNotificationSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import type { Context } from 'cordis'
import {
  selectToolImages,
  ToolOutcomeUnknown,
  type ToolImage,
  type ToolProvider,
  type ToolService,
} from '@lohu/core'
import { loadMcpConfig, objectOf, type McpServer } from './config.ts'

const startupTimeout = 10_000
const requestTimeout = 45_000
const catalogPageSize = 5

interface Connection {
  client: Client
  ready: Promise<void>
  signature: string
  connected: boolean
  catalog?: Promise<Tool[]>
}

function waitFor<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function listTools(client: Client) {
  const tools: Tool[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  const signal = AbortSignal.timeout(startupTimeout)
  do {
    const page = await client.listTools({ cursor }, { signal })
    tools.push(...page.tools)
    cursor = page.nextCursor
    if (cursor !== undefined) {
      if (cursors.has(cursor)) throw new LocalizedError({ code: 'MCP_REPEAT_CURSOR' })
      cursors.add(cursor)
    }
  } while (cursor !== undefined)
  return tools
}

function search(tools: Tool[], query: string, offset: number) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = tools.filter(({ name, description }) =>
    words.every((word) => (name + ' ' + (description ?? '')).toLowerCase().includes(word)),
  )
  return JSON.stringify({
    total: matches.length,
    nextOffset: offset + catalogPageSize < matches.length ? offset + catalogPageSize : null,
    tools: matches.slice(offset, offset + catalogPageSize).map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    })),
  })
}

/** Creates the shared MCP client registry for model tools and operator diagnostics. */
export function createMcpController(readServers: () => readonly McpServer[]) {
  const connections = new Map<string, Connection>()
  async function close() {
    const active = [...connections.values()]
    connections.clear()
    await Promise.allSettled(active.map(({ client }) => client.close()))
  }

  const signatureFor = (server: McpServer) => JSON.stringify(server)
  function refresh() {
    const active = new Map(
      readServers()
        .filter(({ enabled }) => enabled !== false)
        .map((server) => [server.name, server]),
    )
    for (const [name, connection] of connections) {
      const server = active.get(name)
      if (server && signatureFor(server) === connection.signature) continue
      connections.delete(name)
      void connection.client.close().catch(() => undefined)
    }
    return active
  }

  function connectionFor(server: McpServer) {
    const existing = connections.get(server.name)
    if (existing) return existing
    const client = new Client({ name: 'lohu', version: '0.1.0' })
    const transport =
      'url' in server.transport
        ? new StreamableHTTPClientTransport(server.transport.url, {
            requestInit: { headers: server.transport.headers, redirect: 'error' },
          })
        : new StdioClientTransport({ ...server.transport, stderr: 'ignore' })
    const ready = Promise.resolve()
      .then(async () => {
        await server.validateLaunch?.()
        if (connections.get(server.name) !== connection) throw new Error('MCP connection was replaced')
        await client.connect(transport, { timeout: startupTimeout })
      })
      .then(() => {
        connection.connected = true
      })
      .catch(async () => {
        await client.close().catch(() => undefined)
        if (connections.get(server.name) === connection) connections.delete(server.name)
        throw new LocalizedError({ code: 'MCP_CONNECT_FAILED', params: { server: server.name } })
      })
    const connection: Connection = { client, ready, connected: false, signature: signatureFor(server) }
    client.onclose = () => {
      if (connections.get(server.name) === connection) connections.delete(server.name)
    }
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      connection.catalog = undefined
    })
    connections.set(server.name, connection)
    return connection
  }

  async function toolsFor(server: McpServer, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const current = refresh().get(server.name)
    if (!current || signatureFor(current) !== signatureFor(server))
      throw new LocalizedError({ code: 'MCP_CONNECTION_INACTIVE' })
    const connection = connectionFor(server)
    await waitFor(connection.ready, signal)
    if (!connection.client.getServerCapabilities()?.tools) return { connection, tools: [] }
    if (!connection.catalog) {
      const pending = listTools(connection.client).catch(() => {
        if (connection.catalog === pending) connection.catalog = undefined
        throw new LocalizedError({ code: 'MCP_LIST_FAILED', params: { server: server.name } })
      })
      connection.catalog = pending
    }
    return { connection, tools: await waitFor(connection.catalog, signal) }
  }

  function toolsFrom(selected: McpServer[]): ToolService {
    const serverParameter = { type: 'string', enum: selected.map(({ name }) => name) }
    const sources = selected.map(({ name, description }) =>
      description ? name + '（' + description + '）' : name,
    )
    const searchDescription: MessageReference = {
      code: 'TOOL_MCP_SEARCH',
      params: { servers: sources.join('、') },
    }
    return {
      catalog: [
        {
          name: 'mcp_search_tools',
          description: messageText(searchDescription),
          descriptionMessage: searchDescription,
          parameters: {
            type: 'object',
            properties: {
              server: serverParameter,
              query: { type: 'string', description: '可选的工具名或用途关键词。省略时按页列出。' },
              offset: { type: 'integer', minimum: 0, description: '上一页返回的 nextOffset。' },
            },
            required: ['server'],
            additionalProperties: false,
          },
        },
        {
          name: 'mcp_call_tool',
          description: messageText({ code: 'TOOL_MCP_CALL' }),
          descriptionMessage: { code: 'TOOL_MCP_CALL' },
          parameters: {
            type: 'object',
            properties: {
              server: serverParameter,
              tool: { type: 'string' },
              arguments: { type: 'object', additionalProperties: true },
            },
            required: ['server', 'tool', 'arguments'],
            additionalProperties: false,
          },
        },
      ],
      approval(call) {
        if (call.name !== 'mcp_call_tool') return
        const args = objectOf(JSON.parse(call.args))
        if (!args || typeof args.tool !== 'string' || !objectOf(args.arguments)) return
        const server = selected.find(({ name }) => name === args.server)
        if (server) return { kind: 'mcp', server: server.name, tool: args.tool }
      },
      async execute(call, signal, _reportChange, reportImages) {
        const args = objectOf(JSON.parse(call.args))
        const server = selected.find(({ name }) => name === args?.server)
        if (!args || !server) throw new LocalizedError({ code: 'MCP_SERVER_REQUIRED' })
        if (call.name === 'mcp_search_tools') {
          const query = args.query ?? ''
          const offset = args.offset ?? 0
          if (
            typeof query !== 'string' ||
            typeof offset !== 'number' ||
            !Number.isSafeInteger(offset) ||
            offset < 0
          )
            throw new LocalizedError({ code: 'MCP_SEARCH_INVALID' })
          return search((await toolsFor(server, signal)).tools, query, offset)
        }
        const name = args.tool
        const input = objectOf(args.arguments)
        if (call.name !== 'mcp_call_tool' || typeof name !== 'string' || !input)
          throw new LocalizedError({ code: 'MCP_CALL_INVALID' })
        const { connection, tools } = await toolsFor(server, signal)
        if (!tools.some((tool) => tool.name === name))
          throw new LocalizedError({ code: 'MCP_TOOL_NOT_FOUND' })
        const result = await connection.client
          .callTool({ name, arguments: input }, undefined, { signal, timeout: requestTimeout })
          .catch(() => {
            signal?.throwIfAborted()
            throw new ToolOutcomeUnknown({
              code: 'MCP_CALL_FAILED',
              params: { server: server.name, tool: name },
            })
          })
        const parts: string[] = []
        const returnedImages: ToolImage[] = []
        for (const part of 'content' in result && Array.isArray(result.content) ? result.content : []) {
          if (part.type === 'text') {
            parts.push(part.text)
          } else if (part.type === 'image' && !result.isError) {
            returnedImages.push({ mimeType: part.mimeType, data: part.data })
          } else parts.push(`[MCP 内容类型：${part.type}]`)
        }
        const images = selectToolImages(returnedImages)
        const skippedImages = returnedImages.length - images.length
        if (images.length) parts.unshift(`[MCP 返回图片：${images.length}]`)
        if (skippedImages) parts.unshift(`[MCP 跳过图片：${skippedImages}，格式无效或超出大小或数量上限]`)
        if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent))
        const output = parts.join('\n').trim() || 'MCP 工具未返回文本。'
        if (result.isError) throw new Error(output)
        if (images.length) reportImages?.(images)
        return output
      },
    }
  }

  const provider: ToolProvider = {
    forScope({ mode }) {
      const selected = [...refresh().values()].filter(({ modes }) => modes.includes(mode))
      return selected.length ? [toolsFrom(selected)] : []
    },
  }
  return {
    provider,
    refresh,
    close,
    connected: (name: string) => connections.get(name)?.connected === true,
    async inspect(name: string, signal?: AbortSignal): Promise<McpCatalogTool[]> {
      const server = refresh().get(name)
      if (!server) throw new LocalizedError({ code: 'MCP_CONNECTION_INACTIVE' })
      const { tools } = await toolsFor(server, signal)
      return tools.map(({ name, description }) => ({ name, description }))
    },
  }
}

export type McpController = ReturnType<typeof createMcpController>
export { parseMcpServer, readMcpConfig, objectOf, mcpName, type McpServer } from './config.ts'

/** Installs scoped MCP tools from a local file or a live operator-managed registry. */
export function mcpPlugin(config: string | McpController, required = false) {
  return {
    name: 'mcp',
    provide: ['toolProvider'],
    async apply(ctx: Context) {
      const servers = typeof config === 'string' ? await loadMcpConfig(config, required) : undefined
      const controller = typeof config === 'string' ? createMcpController(() => servers ?? []) : config
      ctx.effect(() => controller.close)
      ctx.provide('toolProvider', controller.provider)
    },
  }
}
