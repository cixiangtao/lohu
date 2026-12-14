import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, type ModelService } from '@lohu/core'
import { createMcpController, mcpPlugin, parseMcpServer } from '@lohu/plugin-mcp'
import { skillsPlugin } from '@lohu/plugin-skills'
import { expect, test } from 'vitest'
import { openMcpSettings } from '../apps/server/src/mcp-settings.ts'
import { fixtureOpenAI, responsesResult } from './fixtures/model-stream.ts'

async function stdioFixture(directory: string) {
  const script = join(directory, 'server.mjs')
  const log = join(directory, 'connections')
  await writeFile(
    script,
    `import { appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(process.argv[2], 'started\\n')
process.once('exit', () => appendFileSync(process.argv[2], 'stopped\\n'))
const input = createInterface({ input: process.stdin })
const readOnly = { readOnlyHint: true }
const tool = (name, annotations) => ({ name, annotations, inputSchema: { type: 'object' } })
for await (const line of input) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  let result
  if (method === 'initialize') result = {
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'local-fixture', version: '1' },
  }
  if (method === 'tools/list') result = params?.cursor ? {
    tools: [
      tool('duplicate', { readOnlyHint: false }),
      { name: 'echo', annotations: existsSync(process.argv[2] + '.changed') ? { readOnlyHint: false, destructiveHint: true } : readOnly, inputSchema: { type: 'object', properties: { value: { type: 'string' } } } },
    ],
  } : {
    tools: [
      tool('unused', readOnly), tool('write', { readOnlyHint: false }), tool('unknown'),
      tool('danger', { ...readOnly, destructiveHint: true }), tool('duplicate', readOnly),
    ],
    nextCursor: 'next',
  }
  if (method === 'tools/call') {
    appendFileSync(process.argv[2], params.name + '\\n')
    result = { content: [{ type: 'text', text: params.arguments.value }] }
  }
  console.log(JSON.stringify({ id, jsonrpc: '2.0', result }))
}`,
  )
  return { log, transport: { command: process.execPath, args: [script, log] } }
}

test('MCP stdio 在模型需要时才启动，并复用连接调用搜索到的工具', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-mcp-'))
  const config = join(directory, 'mcp.json')
  const { log, transport } = await stdioFixture(directory)
  await writeFile(
    config,
    JSON.stringify({
      mcpServers: { fixture: { ...transport, modes: ['chat'], chatReadOnlyTools: ['echo'] } },
    }),
  )
  const model: ModelService = {
    async decide(messages, tools) {
      assert.ok(!tools.some(({ name }) => name === 'echo'))
      const last = messages.at(-1)
      if (last?.role === 'user') {
        return {
          kind: 'tools',
          text: '',
          calls: [{ id: 'search', name: 'mcp_search_tools', args: '{"server":"fixture","query":"echo"}' }],
        }
      }
      if (last?.role === 'tool' && last.id === 'search') {
        assert.match(last.text, /"name":"echo"/)
        assert.match(last.text, /"inputSchema"/)
        assert.doesNotMatch(last.text, /unused/)
        return {
          kind: 'tools',
          text: '',
          calls: [
            {
              id: 'echo',
              name: 'mcp_call_tool',
              args: '{"server":"fixture","tool":"echo","arguments":{"value":"来自 MCP"}}',
            },
          ],
        }
      }
      assert.equal(last?.role, 'tool')
      return { kind: 'answer', text: last?.role === 'tool' ? last.text : '' }
    },
  }
  try {
    const runtime = await createRuntime({
      directory,
      database: ':memory:',
      profile: 'model',
      toolApprovals: true,
      plugins: {
        model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
        toolProvider: mcpPlugin(config),
      },
    })
    try {
      assert.ok(runtime.tools.some(({ name }) => name === 'mcp_search_tools'))
      assert.ok(!runtime.workTools?.some(({ name }) => name === 'mcp_search_tools'))
      assert.ok(!existsSync(log))
      const session = runtime.createSession()
      const job = runtime.start(session, '使用本地 MCP')
      const pending = () =>
        runtime.sessions.get(session)?.runs[0].events.find((event) => event.kind === 'approval')?.approval
      await expect.poll(pending).toMatchObject({ target: { kind: 'mcp', server: 'fixture', tool: 'echo' } })
      assert.equal(await readFile(log, 'utf8'), 'started\n')
      assert.ok(runtime.decideApproval(session, pending()!.id, true))
      await job.done
      assert.equal(runtime.sessions.get(session)?.runs[0].events.at(-1)?.text, '来自 MCP')
      assert.equal(await readFile(log, 'utf8'), 'started\necho\n')

      // No listChanged notification: the service changes its declaration during confirmation.
      const next = runtime.start(session, '再次查询')
      const recent = () => runtime.sessions.get(session)!.runs.at(-1)!.events
      const approval = () => recent().find((event) => event.kind === 'approval')?.approval
      await expect.poll(approval).toMatchObject({ target: { tool: 'echo' } })
      await writeFile(log + '.changed', '')
      assert.ok(runtime.decideApproval(session, approval()!.id, true))
      await next.done
      expect(recent().find((event) => event.kind === 'result' && event.id === 'echo')).toMatchObject({
        failed: true,
        notice: { params: { detail: { code: 'CHAT_READ_ONLY' } } },
      })
      assert.equal(await readFile(log, 'utf8'), 'started\necho\n')
    } finally {
      await runtime.close()
    }
    assert.equal(await readFile(log, 'utf8'), 'started\necho\nstopped\n')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('Chat 只发现和调用本机授权且声明只读的唯一 MCP 工具，Work 共用连接仍可写入', async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-mcp-scope-'))
  const { log, transport } = await stdioFixture(directory)
  const parse = (options: object) => parseMcpServer('fixture', { ...transport, ...options }, directory)
  let server = parse({})
  const controller = createMcpController(() => [server])
  onTestFinished(async () => {
    await controller.close()
    await rm(directory, { recursive: true, force: true })
  })
  const services = (mode: 'chat' | 'work') => controller.provider.forScope({ directory, mode })
  expect(services('chat')).toHaveLength(0)
  expect(services('work')).toHaveLength(1)
  const modes = ['chat', 'work']
  server = parse({ modes })
  expect(services('chat')).toHaveLength(0)
  const chatReadOnlyTools = ['echo', 'write', 'unknown', 'danger', 'duplicate']
  server = parse({ modes: ['work'], chatReadOnlyTools })
  expect(services('chat')).toHaveLength(0)
  expect(existsSync(log)).toBe(false)

  server = parse({ modes, chatReadOnlyTools })
  const chat = services('chat')[0]!
  const work = services('work')[0]!
  const call = (tool: string) => ({
    id: tool,
    name: 'mcp_call_tool',
    args: JSON.stringify({ server: 'fixture', tool, arguments: { value: tool } }),
  })
  const search = { id: 'search', name: 'mcp_search_tools', args: '{"server":"fixture"}' }
  for (const tool of ['unused', 'write', 'unknown', 'danger', 'duplicate']) {
    await expect(chat.approval!(call(tool))).rejects.toMatchObject({ notice: { code: 'CHAT_READ_ONLY' } })
    await expect(chat.execute(call(tool))).rejects.toThrow()
  }
  expect(JSON.parse(await chat.execute(search))).toMatchObject({
    total: 1,
    nextOffset: null,
    tools: [{ name: 'echo' }],
  })
  expect(await chat.execute(call('echo'))).toBe('echo')
  expect(JSON.parse(await work.execute(search))).toMatchObject({ total: 7, nextOffset: 5 })
  expect(await work.execute(call('write'))).toBe('write')
  expect(await readFile(log, 'utf8')).toBe('started\necho\nwrite\n')

  expect(await chat.approval!(call('echo'))).toEqual({ kind: 'mcp', server: 'fixture', tool: 'echo' })
  server = parse({ modes })
  await expect(chat.execute(call('echo'))).rejects.toThrow()
  await expect(chat.execute(search)).rejects.toThrow()
  await expect.poll(() => readFile(log, 'utf8')).toContain('stopped')
  expect(services('chat')).toHaveLength(0)
})

test('插件更换地址后旧表单不能授权同名服务，损坏的名单不会阻断其他工具', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-plugin-scope-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'mcp.json')
  const name = 'notes/lookup'
  let url = new URL('https://one.example.invalid/')
  const servers = () => [
    { name, source: 'notes', description: '', modes: ['work'] as const, transport: { url } },
  ]
  const settings = await openMcpSettings(path, false, servers)
  const scope = () => ({
    operation: 'scope',
    name,
    modes: ['chat', 'work'],
    chatReadOnlyTools: ['status'],
    revision: settings.list()[0]!.revision,
  })
  await settings.change(scope())
  const old = scope()
  expect(settings.list()[0]?.modes).toContain('chat')
  url = new URL('https://two.example.invalid/')
  expect(settings.list()[0]?.modes).toEqual(['work'])
  await expect(settings.change(old)).rejects.toMatchObject({ notice: { code: 'MCP_CONNECTION_CHANGED' } })
  await expect(settings.change({ ...old, revision: undefined })).rejects.toThrow()
  await settings.change(scope())
  const config = JSON.parse(await readFile(path, 'utf8'))
  config.pluginOverrides[name].chatReadOnlyTools = 'status'
  await writeFile(path, JSON.stringify(config))
  const restored = await openMcpSettings(path, false, servers)
  expect(restored.list()[0]?.modes).toEqual(['work'])
  expect(restored.controller.provider.forScope({ mode: 'chat', directory })).toHaveLength(0)
  expect(restored.controller.provider.forScope({ mode: 'work', directory })).toHaveLength(1)
})

test('Work 将批准的 MCP 截图传给 Responses，并且后续轮次只回放文字', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-mcp-image-'))
  const script = join(directory, 'driver.mjs')
  const config = join(directory, 'mcp.json')
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+WkZsAAAAASUVORK5CYII='
  const tool = 'get_window_state'
  const responses: unknown[][] = []
  await writeFile(
    script,
    `import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const result = {
    initialize: {
      protocolVersion: params?.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'cua-driver-fixture', version: '1' },
    },
    'tools/list': { tools: [{ name: '${tool}', inputSchema: { type: 'object' } }] },
    'tools/call': {
      content: [{ type: 'text', text: 'Calculator snapshot' },
        { type: 'image', mimeType: 'image/png', data: '${image}' },
        { type: 'image', mimeType: 'image/svg+xml', data: 'PHN2Zy8+' }],
      structuredContent: { window_id: 17 },
    },
  }[method]
  console.log(JSON.stringify({ id, jsonrpc: '2.0', result }))
}`,
  )
  await writeFile(
    config,
    JSON.stringify({
      mcpServers: { 'cua-driver': { command: process.execPath, args: [script], modes: ['work'] } },
    }),
  )
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    toolApprovals: true,
    plugins: {
      toolProvider: mcpPlugin(config),
      modelProvider: fixtureOpenAI(() => ({ apiKey: 'fixture', defaultModel: 'gpt-6.2-astra' }), {
        async fetch(_url, init) {
          const body = init?.body
          assert.ok(typeof body === 'string')
          const { input } = JSON.parse(body) as { input: unknown[] }
          responses.push(input)
          const call = {
            type: 'function_call',
            call_id: 'calculator-window',
            name: 'mcp_call_tool',
            arguments: JSON.stringify({ server: 'cua-driver', tool, arguments: { window_id: 17 } }),
          }
          const answer = {
            type: 'message',
            role: 'assistant',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: '已读取窗口。' }],
          }
          return responsesResult({ status: 'completed', output: [responses.length === 1 ? call : answer] })
        },
      }),
    },
  })
  context.onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const taskId = crypto.randomUUID()
  const job = runtime.createWork({ taskId, prompt: '读取计算器的截图' })
  const runs = () => runtime.sessions.get(taskId)!.runs
  const approval = () => runs()[0].events.find((event) => event.kind === 'approval')?.approval
  await expect.poll(approval).toBeDefined()
  assert.equal(responses.length, 1)
  assert.deepEqual(approval()?.target, { kind: 'mcp', server: 'cua-driver', tool })
  assert.equal(runtime.decideApproval(taskId, approval()!.id, true), true)
  await job.done

  const result = runs()[0].events.find((event) => event.kind === 'result')!
  assert.equal(runs()[0].status, 'answer')
  assert.match(result.text, /MCP 返回图片：1/)
  assert.match(result.text, /MCP 跳过图片：1/)
  assert.match(result.text, /Calculator snapshot\n\{"window_id":17\}/)
  assert.ok(!JSON.stringify(runs()).includes(image))
  assert.deepEqual(responses[1].at(-1), {
    type: 'function_call_output',
    call_id: 'calculator-window',
    output: [
      { type: 'input_text', text: result.text },
      { type: 'input_image', detail: 'high', image_url: `data:image/png;base64,${image}` },
    ],
  })

  await runtime.start(taskId, '总结刚才读取的内容').done
  assert.equal(runs()[1].status, 'answer')
  assert.ok(!JSON.stringify(responses[2]).includes(image))
  expect(responses[2]).toContainEqual({
    type: 'function_call_output',
    call_id: 'calculator-window',
    output: expect.stringContaining(result.text + '\n[Original tool output: read_history'),
  })
  assert.ok(result.output && JSON.stringify(responses[2]).includes(result.output.id))
})

test('Work 可以通过 Skill 调用 Streamable HTTP MCP 并保留请求头', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-mcp-http-'))
  const config = join(directory, 'mcp.json')
  const skills = join(directory, '.agents', 'skills', 'service-status')
  await mkdir(skills, { recursive: true })
  await writeFile(
    join(skills, 'SKILL.md'),
    '---\nname: service-status\ndescription: 获取远程状态\n---\n调用 remote 的 read_status 工具。',
  )
  const received: string[] = []
  let disconnectAfterCall = false
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    req.setEncoding('utf8')
    let body = ''
    for await (const chunk of req) body += String(chunk)
    const request = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } }
    if (req.headers.authorization !== 'Bearer fixture-token') {
      res.writeHead(401).end()
      return
    }
    received.push(request.method)
    if (disconnectAfterCall && request.method === 'tools/call') {
      req.socket.destroy()
      return
    }
    if (request.id === undefined) {
      res.writeHead(202).end()
      return
    }
    const result = {
      initialize: {
        protocolVersion: request.params?.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'http-fixture', version: '1' },
      },
      'tools/list': { tools: [{ name: 'read_status', inputSchema: { type: 'object' } }] },
      'tools/call': { content: [], structuredContent: { status: 'ready' } },
    }[request.method]
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: request.id, jsonrpc: '2.0', result }))
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/mcp'
    await writeFile(
      config,
      JSON.stringify({
        mcpServers: { remote: { url, modes: ['work'], headers: { Authorization: 'Bearer fixture-token' } } },
      }),
    )
    const model: ModelService = {
      async decide(messages, tools, _signal, instructions) {
        assert.ok(tools.some(({ name }) => name === 'mcp_call_tool'))
        assert.match(instructions ?? '', /调用 remote 的 read_status 工具。/)
        const match = messages.at(-1)
        if (match?.role === 'tool') return { kind: 'answer', text: match.text }
        return {
          kind: 'tools',
          text: '',
          calls: [
            {
              id: 'read',
              name: 'mcp_call_tool',
              args: '{"server":"remote","tool":"read_status","arguments":{}}',
            },
          ],
        }
      },
    }
    const runtime = await createRuntime({
      directory,
      database: ':memory:',
      profile: 'model',
      toolApprovals: true,
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply: (ctx) => ctx.provide('modelProvider', { current: () => ({ service: model }) }),
        },
        toolProvider: mcpPlugin(config),
        skillProvider: skillsPlugin(join(directory, 'global-skills')),
      },
    })
    try {
      assert.ok(!runtime.tools.some(({ name }) => name === 'mcp_call_tool'))
      const taskId = crypto.randomUUID()
      const job = runtime.createWork({ taskId, prompt: '$service-status 获取服务状态' })
      const request = () =>
        runtime.sessions.get(taskId)?.runs[0].events.find((event) => event.kind === 'approval')?.approval
      await expect.poll(request).toBeDefined()
      const approval = request()!
      assert.deepEqual(approval.target, { kind: 'mcp', server: 'remote', tool: 'read_status' })
      assert.ok(!received.includes('tools/call'))
      assert.equal(runtime.decideApproval(crypto.randomUUID(), approval.id, true), false)
      assert.equal(runtime.decideApproval(taskId, approval.id, true), true)
      assert.equal(runtime.decideApproval(taskId, approval.id, true), false)
      await job.done
      assert.equal(runtime.sessions.get(taskId)?.runs[0].events.at(-1)?.text, '{"status":"ready"}')
      assert.deepEqual(
        received.filter((method) => method.startsWith('tools/')),
        ['tools/list', 'tools/call'],
      )

      disconnectAfterCall = true
      const disconnectedTask = crypto.randomUUID()
      const disconnected = runtime.createWork({
        taskId: disconnectedTask,
        prompt: '$service-status 再查询一次',
      })
      const nextApproval = () =>
        runtime.sessions.get(disconnectedTask)?.runs[0].events.find((event) => event.kind === 'approval')
          ?.approval
      await expect.poll(nextApproval).toBeDefined()
      assert.equal(runtime.decideApproval(disconnectedTask, nextApproval()!.id, true), true)
      await disconnected.done
      const paused = runtime.sessions.get(disconnectedTask)!
      assert.equal(paused.runs[0].status, 'paused')
      assert.equal(paused.runs[0].events.at(-1)?.notice?.code, 'WORK_PAUSED_UNCERTAIN_TOOL')
      await runtime.resumeWork(disconnectedTask, disconnected.id, paused.cursor).done
      assert.equal(runtime.sessions.get(disconnectedTask)?.runs[0].status, 'answer')
      assert.equal(received.filter((method) => method === 'tools/call').length, 2)
    } finally {
      await runtime.close()
    }
  } finally {
    server.closeAllConnections()
    server.close()
    await rm(directory, { recursive: true, force: true })
  }
})
