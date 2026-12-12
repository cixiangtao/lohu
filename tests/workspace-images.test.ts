import { mkdtemp, writeFile, symlink, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ToolImage } from '@lohu/core'
import { anthropicProvider, customProvider, modelProviderPlugin } from '@lohu/providers'
import { newCustomProvider } from '@lohu/protocol'
import { openModelSettings } from '../apps/server/src/model-settings.ts'
import { createWorkspaceTools } from '../packages/core/src/plugins/tools.ts'
import { claudeResult, responsesResult } from './fixtures/model-stream.ts'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOcD+1sAAAAASUVORK5CYII='
test('工作区图片按文件签名读取，拒绝越界路径、链接、超限、非图片和纯文本模型', async ({ onTestFinished }) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'lohu-workspace-pixels-')))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, '画面.data'), Buffer.from(png, 'base64'))
  await writeFile(join(directory, '伪装.png'), 'ordinary text')
  await writeFile(join(directory, 'big.png'), Buffer.alloc(5 * 1024 * 1024 + 1))
  await symlink(join(directory, '画面.data'), join(directory, 'link.png'))
  const images: ToolImage[] = []
  const run = (path: string, capable = true) =>
    createWorkspaceTools(directory, undefined, capable).execute(
      { id: 'call', name: 'read_image', args: JSON.stringify({ path }) },
      undefined,
      undefined,
      (parts) => images.push(...parts),
    )
  expect(JSON.parse(await run('画面.data'))).toEqual({
    path: '画面.data',
    bytes: Buffer.from(png, 'base64').length,
    image: 'image/png',
  })
  for (const [path, code] of [
    ['../other.png', 'DOCUMENT_PATH_INVALID'],
    ['link.png', 'TOOL_PATH_NOT_FOUND'],
    ['伪装.png', 'WORKSPACE_IMAGE_FORMAT'],
    ['big.png', 'WORKSPACE_IMAGE_SIZE'],
  ])
    await expect(run(path)).rejects.toMatchObject({ notice: { code } })
  await expect(run('画面.data', false)).rejects.toMatchObject({ notice: { code: 'WORKSPACE_IMAGE_MODEL' } })
  expect(images).toEqual([{ mimeType: 'image/png', data: png }])
})

test('Work 把磁盘原图交给 Messages 的工具结果，按模型 ID 保存自定义视觉能力', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-image-'))
  const path = '最新示意图.png'
  await writeFile(join(directory, path), Buffer.from(png, 'base64'))
  const bodies: string[] = []
  const adapter = anthropicProvider({
    fetch: async (_url, init) => {
      bodies.push(await new Response(init?.body).text())
      return bodies.length === 1
        ? claudeResult(
            [{ type: 'tool_use', id: 'toolu_image', name: 'read_image', input: { path } }],
            'tool_use',
          )
        : claudeResult([{ type: 'text', text: '查看完毕' }])
    },
  })
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: modelProviderPlugin([adapter], () => ({ apiKey: 'fixture' })) },
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const taskId = crypto.randomUUID()
  await runtime.createWork({ taskId, prompt: '查看设计图 @' + path, model: 'anthropic/claude-sonnet-5-5' })
    .done
  expect(bodies).toHaveLength(2)
  const last = JSON.parse(bodies[1]).messages.at(-1).content
  expect(last).toContainEqual(
    expect.objectContaining({
      type: 'tool_result',
      tool_use_id: 'toolu_image',
      content: expect.arrayContaining([
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
      ]),
    }),
  )
  const turn = runtime.sessions.get(taskId)!.runs[0]
  const result = turn.events.find((e) => e.kind === 'result')!
  expect(result.text).toContain(path)
  expect(runtime.sessions.outputs!.image(result.output!, 1).data).toBe(png)
  const file = join(directory, 'models.json')
  const store = await openModelSettings(file)
  await store.save({
    provider: newCustomProvider,
    name: 'Lab',
    baseURL: 'http://127.0.0.1:1/v1',
    protocol: 'responses',
    auth: 'none',
    modelIds: ['eyes', 'words'],
    imageModelIds: ['eyes'],
  })
  const saved = (await openModelSettings(file)).providers().find((p) => p.name === 'Lab')!
  expect(saved.custom?.imageModelIds).toEqual(['eyes'])
  const gateway = customProvider({
    id: saved.id,
    name: saved.name,
    baseURL: saved.baseURL!,
    ...saved.custom!,
    modelIds: ['eyes', 'words'],
  })
  expect(gateway.createModel('', 'eyes').imageInput).toBe(true)
  expect(gateway.createModel('', 'words').imageInput).toBe(false)
  await store.save({ provider: saved.id, imageModelIds: [] })
  expect(store.providers().find((p) => p.id === saved.id)?.custom?.imageModelIds).toBeUndefined()
})

test('同一网关切到纯文本模型后，工具轮返回能力提示', async ({ onTestFinished }) => {
  const bodies: string[] = []
  const adapter = customProvider(
    {
      id: 'fixture',
      name: 'Lab',
      baseURL: 'http://127.0.0.1:1/v1',
      protocol: 'responses',
      requestPath: '/responses',
      auth: 'none',
      stream: true,
      modelIds: ['eyes', 'words'],
      imageModelIds: ['eyes'],
    },
    {
      fetch: async (_url, init) => {
        bodies.push(await new Response(init?.body).text())
        const output =
          bodies.length === 1
            ? [
                {
                  type: 'function_call',
                  id: 'fc',
                  call_id: 'read',
                  name: 'read_image',
                  arguments: JSON.stringify({ path: 'missing.png' }),
                  status: 'completed',
                },
              ]
            : [
                {
                  type: 'message',
                  id: 'msg',
                  role: 'assistant',
                  status: 'completed',
                  content: [{ type: 'output_text', text: '请切换模型', annotations: [] }],
                },
              ]
        return responsesResult({ status: 'completed', output })
      },
    },
  )
  const runtime = await createRuntime({
    directory: 'examples/notes',
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: modelProviderPlugin([adapter], () => ({ apiKey: '' })) },
  })
  onTestFinished(() => runtime.close())
  const session = runtime.createSession()
  await runtime.start(session, '查看图片', 'fixture/words').done
  const result = runtime.sessions.get(session)!.runs[0].events.find((event) => event.kind === 'result')!
  expect(result.failed).toBe(true)
  expect(result.text).toContain('图片输入')
  expect(bodies).toHaveLength(2)
  const receipt = JSON.parse(bodies[1]).input.find(
    (item: { type: string }) => item.type === 'function_call_output',
  )
  expect(receipt.output).toContain('图片输入')
  expect(bodies[1]).not.toContain('data:image/')
})
