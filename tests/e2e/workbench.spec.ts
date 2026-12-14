import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { expect } from 'playwright/test'
import { beforeAll, inject, test as baseTest } from 'vitest'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createRuntime, type LoopService, type ModelProvider, type ToolProvider } from '@lohu/core'
import { webServer } from '@lohu/server'
import { anthropicProvider, openAIProvider, openRouterProvider, type ModelAdapter } from '@lohu/providers'
import type {
  ChatEditRequest,
  ContextPreviewRequest,
  DirectWorkRequest,
  ModelSettings,
  ModelSettingsUpdate,
  RunRequest,
  RuntimeInfo,
  Workspace,
  WorkRequest,
} from '@lohu/protocol'
import { openModelSettings } from '../../apps/server/src/model-settings.ts'
import { openSchedules } from '../../apps/server/src/schedules.ts'
import { claudeResult, responsesResult } from '../fixtures/model-stream.ts'
import { openChatGateway } from '../fixtures/chat-gateway.ts'
import { openPluginSettings } from '../../apps/server/src/plugin-settings.ts'
import { openSkillSettings } from '../../apps/server/src/skill-settings.ts'
import { openMcpSettings } from '../../apps/server/src/mcp-settings.ts'
import { openComputerAccess } from '../../apps/server/src/computer-access.ts'
import { createCommandTools } from '../../apps/server/src/command-tools.ts'
import { mcpPlugin } from '@lohu/plugin-mcp'
import { skillsPlugin } from '@lohu/plugin-skills'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  return () => browser.close()
})

const test = baseTest.extend<{ page: Page }>({
  page: async ({ onTestFinished }, use) => {
    const context = await browser.newContext({
      baseURL: inject('e2eBaseURL'),
      viewport: { width: 1360, height: 850 },
      locale: 'zh-CN',
    })
    onTestFinished(() => context.close())
    context.setDefaultTimeout(10_000)
    await use(await context.newPage())
  },
})

async function openHistory(page: Page, pin = false) {
  await page.getByRole('button', { name: '打开会话导航' }).click()
  if (pin) await page.getByRole('button', { name: '固定列表', exact: true }).click()
}

async function expectDialogFrame(dialog: Locator) {
  await expect(dialog).toHaveCSS('border-radius', '20px')
  await expect(dialog).toBeInViewport({ ratio: 1 })
  const header = dialog.locator('.ha-dialog-head')
  await expect(header).toHaveCSS('min-height', '56px')
  await expect(header.getByRole('heading')).toHaveCSS('font-size', '15px')
  await expect(header.getByRole('button', { name: '关闭', exact: true })).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
}

async function openMobileSettings(page: Page) {
  await page.getByRole('button', { name: '打开会话导航' }).click()
  const navigation = page.getByRole('dialog', { name: '会话导航' })
  const button = navigation.getByRole('button', { name: '设置', exact: true })
  await expect(button).toBeInViewport()
  await button.click()
  await expect(navigation).toHaveCount(0)
}

async function chooseSetting(page: Page, field: Locator, name: string) {
  await field.click()
  await page.getByRole('listbox').getByRole('option', { name, exact: true }).click()
}

for (const mode of ['chat', 'work'] as const) {
  test.concurrent(`${mode} 实时显示工具进度、推理摘要和 Markdown，刷新后继续接收正文`, async ({
    page,
    onTestFinished,
  }) => {
    const gate = new EventEmitter()
    const tools = once(gate, 'tools')
    const verified = once(gate, 'verified')
    const reason = once(gate, 'reason')
    const moreReasoning = once(gate, 'moreReasoning')
    const answer = once(gate, 'answer')
    const next = once(gate, 'next')
    const finish = once(gate, 'finish')
    const runtime = await createRuntime({
      directory: 'examples/notes',
      database: ':memory:',
      profile: 'model',
      plugins: {
        toolProvider: {
          provide: ['toolProvider'],
          apply(ctx) {
            ctx.provide('toolProvider', {
              forScope: () => [
                {
                  readOnly: true,
                  catalog: [{ name: 'verify_startup', description: '检查启动命令', parameters: {} }],
                  async execute() {
                    await verified
                    return '检查完毕'
                  },
                },
              ],
            } satisfies ToolProvider)
          },
        },
        modelProvider: {
          provide: ['modelProvider'],
          apply(ctx) {
            ctx.provide('modelProvider', {
              current: () => ({
                name: 'fixture-stream',
                service: {
                  async decide(messages, _tools, _signal, _instructions, _usage, reportOutput) {
                    if (messages.at(-1)?.role !== 'tool') {
                      await tools
                      return {
                        kind: 'tools',
                        text: '我先检查启动命令。',
                        calls: [
                          { id: 'list', name: 'list_files', args: '{"path":"."}' },
                          { id: 'verify', name: 'verify_startup', args: '{}' },
                          { id: 'read', name: 'read_file', args: '{"path":"missing.md"}' },
                        ],
                      }
                    }
                    await reason
                    reportOutput?.({ channel: 'reasoning', text: '先检查项目入口。' })
                    await moreReasoning
                    reportOutput?.({ channel: 'reasoning', text: '已找到启动命令。' })
                    await answer
                    reportOutput?.({ channel: 'commentary', text: '我会列出启动步骤。' })
                    reportOutput?.({ channel: 'answer', text: '**第一步' })
                    await next
                    reportOutput?.({ channel: 'answer', text: '**\n\n运行 `node index.mjs`。' })
                    await finish
                    return { kind: 'answer', text: '**第一步**\n\n运行 `node index.mjs`。' }
                  },
                },
              }),
            } satisfies ModelProvider)
          },
        },
      },
    })
    const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    onTestFinished(async () => {
      gate.emit('tools')
      gate.emit('verified')
      gate.emit('reason')
      gate.emit('moreReasoning')
      gate.emit('answer')
      gate.emit('next')
      gate.emit('finish')
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await Promise.all([closed, runtime.close()])
    })
    const session = mode === 'chat' ? runtime.sessions.create() : crypto.randomUUID()
    const prompt = '写启动说明'
    const run =
      mode === 'chat'
        ? runtime.start(session, prompt, 'fixture-stream')
        : runtime.createWork({ taskId: session, prompt, model: 'fixture-stream' })
    await page.goto(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/?mode=${mode}&session=${session}`,
    )

    const thinking = page.getByRole('status').filter({ hasText: '正在思考' })
    await expect(thinking).toContainText('fixture-stream')
    if (mode === 'chat') await page.setViewportSize({ width: 390, height: 800 })
    gate.emit('tools')
    const activity = page.locator('.ha-tool-progress')
    await expect(activity).toContainText('verify_startup运行中')
    await expect(activity).toContainText('list_files完成')
    await expect(activity).toContainText('还有 1 个工具排队中')
    await expect(activity).toBeInViewport()
    await expect(thinking).toHaveCount(0)
    await page.reload()
    await expect(activity).toContainText('verify_startup运行中')
    await expect(page.getByText('我先检查启动命令。')).toHaveCount(1)
    gate.emit('verified')
    await expect(activity).toContainText('verify_startup完成')
    await expect(activity).toContainText('read_file失败')
    await expect(thinking).toBeVisible()
    gate.emit('reason')
    const summary = page.getByRole('button', { name: '推理摘要', exact: true })
    await expect(page.getByText('先检查项目入口。')).toBeVisible()
    gate.emit('moreReasoning')
    const summaryText = page.getByText('先检查项目入口。已找到启动命令。')
    await expect(summaryText).toBeVisible()
    await expect(thinking).toBeVisible()
    await summary.click()
    gate.emit('answer')
    const draft = page.locator('[data-streamdown="strong"]').filter({ hasText: /^第一步$/ })
    await expect(draft).toBeVisible()
    await expect(thinking).toHaveCount(0)
    await expect(summary).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('我会列出启动步骤。')).toBeVisible()
    expect(runtime.sessions.get(session)?.runs[0]?.status).toBe('running')

    await page.reload()
    await expect(draft).toBeVisible()
    await expect(summaryText).toBeVisible()
    gate.emit('next')
    const command = page.locator('code').filter({ hasText: /^node index\.mjs$/ })
    await expect(command).toBeVisible()
    expect(runtime.sessions.get(session)?.runs[0]?.status).toBe('running')
    gate.emit('finish')
    await run.done
    await expect(command).toHaveCount(1)
    expect(runtime.sessions.get(session)?.runs[0]?.status).toBe('answer')
    if (mode === 'work') {
      const goal = page.locator('.ha-work-goal')
      await goal.locator('summary').click()
      await goal.getByLabel('目标内容').fill('再核对一轮启动步骤')
      await goal.getByLabel('轮次上限').fill('1')
      await goal.getByLabel('服务重启后自动恢复').check()
      await goal.getByRole('button', { name: '启用跨轮目标' }).click()
      await expect(goal.getByText(/已达到目标的轮次上限/)).toBeVisible()
      await page.reload()
      await expect(goal.locator('p').filter({ hasText: '再核对一轮启动步骤' })).toBeVisible()
      await goal.getByRole('button', { name: '清除目标' }).click()
      await expect(goal.locator('p').filter({ hasText: '再核对一轮启动步骤' })).toHaveCount(0)
    }
  })
}

test('重新编辑在原对话中替换提问并重新生成回答', async ({ page, onTestFinished }) => {
  const preceding = '记住入口文件'
  const original = '列出开发命令'
  const later = '补充部署信息'
  const revisedLatest = '补充测试信息'
  const revised = '只列生产命令'
  const loop: LoopService = {
    async *run({ prompt, history }) {
      yield {
        kind: 'answer',
        text:
          '已回答：' +
          [...history.filter(({ role }) => role === 'user').map(({ text }) => text), prompt].join(' · '),
      }
    },
  }
  const runtime = await createRuntime({
    directory: 'examples/notes',
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      loop: {
        provide: ['loop'],
        apply(ctx) {
          ctx.provide('loop', loop)
        },
      },
    },
  })
  const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await Promise.all([closed, runtime.close()])
  })
  const session = runtime.createSession()
  await runtime.start(session, preceding).done
  const source = runtime.start(session, original)
  await source.done
  const latest = runtime.start(session, later)
  await latest.done
  const originalRuns = runtime.sessions.get(session)?.runs
  const route = `http://127.0.0.1:${(server.address() as AddressInfo).port}/?session=${session}`
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(route)
  const composer = page.getByRole('textbox', { name: '任务内容' })
  const edit = (prompt: string) =>
    page
      .locator('article')
      .filter({ has: page.getByText(prompt, { exact: true }) })
      .getByRole('button', { name: '重新编辑提问' })
  const draft = '另一个待发送的草稿'
  await composer.fill(draft)
  await edit(later).click()
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue(later)
  await expect(page.getByText('重新发送后将生成新的回答。')).toBeVisible()
  await composer.fill('准备取消的修改')
  await page.getByRole('button', { name: '取消编辑' }).click()
  await expect(composer).toHaveValue(draft)
  await edit(later).click()
  await composer.fill(revisedLatest)
  await page.getByRole('button', { name: '重新发送' }).click()
  await expect(
    page.getByText(`已回答：${preceding} · ${original} · ${revisedLatest}`, { exact: true }),
  ).toBeVisible()
  await expect(page).toHaveURL(route)
  await expect(page.locator('article')).toHaveCount(3)
  await expect(page.getByText(later, { exact: true })).toHaveCount(0)
  await expect(composer).toHaveValue(draft)

  await edit(original).click()
  await expect(page.getByText('重新发送后将生成新的回答，并移除此轮之后的消息。')).toBeVisible()
  await composer.fill(revised)
  const save = page.waitForRequest((request) => request.url().endsWith('/runs/' + source.id + '/edit'))
  await page.getByRole('button', { name: '重新发送' }).click()
  const request = await save
  const payload = request.postDataJSON() as ChatEditRequest
  await expect(page).toHaveURL(route)
  await expect(page.getByText(`已回答：${preceding} · ${revised}`, { exact: true })).toBeVisible()
  await expect(page.locator('article')).toHaveCount(2)
  const updated = runtime.sessions.get(session)
  expect(updated?.runs[0]).toEqual(originalRuns?.[0])
  expect(updated?.runs.map(({ prompt }) => prompt)).toEqual([preceding, revised])
  expect(runtime.sessions.list()).toMatchObject([{ id: session, count: 2 }])
  expect((await page.request.post(request.url(), { data: payload })).status()).toBe(202)
  expect(runtime.sessions.get(session)).toEqual(updated)
  expect(runtime.sessions.chatHistoryThrough?.(session, latest.id)).toEqual(originalRuns)
  const stale = await page.request.post(request.url().replace(source.id, payload.editId), {
    data: { ...payload, editId: crypto.randomUUID() },
  })
  expect(stale.status()).toBe(409)
  expect(await stale.json()).toMatchObject({ code: 'CHAT_EDIT_STALE' })
  expect(runtime.sessions.get(session)).toEqual(updated)

  await page.reload()
  await expect(page).toHaveURL(route)
  await expect(page.getByText(`已回答：${preceding} · ${revised}`, { exact: true })).toBeVisible()
  await expect(page.locator('article')).toHaveCount(2)
})

test('切换 Chat 和 Work、直接执行及从对话交接', async ({ page, onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-e2e-'))
  const project = join(directory, '项目甲')
  const file = 'getting-started.zh.md'
  const target = join(project, file)
  const directFile = 'direct-guide.md'
  const directPrompt = `读取 README，生成 ${directFile}`
  const question = '为什么指南里用了这个启动命令？'
  const svgFile = 'mark.svg'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>'
  const createSvg = '生成一个 SVG 标识，保存为 mark.svg'
  const configFile = 'package.json'
  const originalConfig = '{"version":"0.1.0"}\n'
  const edit = '把 package.json 的版本号改为 0.2.0'
  const source = '项目启动命令为 node index.mjs。'
  const modelId = 'fixture-work'
  await mkdir(project)
  const projectRoot = await realpath(project)
  await writeFile(join(project, 'README.md'), source)
  await writeFile(join(project, configFile), originalConfig)
  const settings = await openModelSettings(join(directory, '.models.json'))
  await settings.save({ apiKey: 'fixture-key' })
  const provider: ModelProvider = {
    current: () => ({
      name: modelId,
      service: {
        analyzeContext({ history, prompt, taskInstructions, tools }) {
          return {
            contextWindow: 400_000,
            tokens: {
              instructions: taskInstructions?.length ?? 0,
              toolDefinitions: tools.length,
              history: history.filter(({ role }) => role === 'user' || role === 'assistant').length,
              toolHistory: history.filter(({ role }) => role === 'tool' || role === 'request').length,
              draft: prompt.length,
            },
          }
        },
        async decide(messages, tools, _signal, _instructions, reportUsage) {
          reportUsage?.({ input: 20, output: 5, total: 25, cachedInput: 3, reasoningOutput: 2 })
          const last = messages.at(-1)
          if (!tools.length) {
            expect(messages.some((message) => message.text.includes('根据 README 生成中文上手指南'))).toBe(
              true,
            )
            expect(messages.some((message) => message.text.includes(file))).toBe(true)
            return { kind: 'answer', text: `根据 README 编写中文上手指南，保存为 ${file}。` }
          }
          if (!tools.some(({ name }) => name === 'create_document'))
            return { kind: 'answer', text: '方案已确认。' }
          const prompt = messages.findLast(({ role }) => role === 'user')?.text
          if (prompt?.endsWith(question)) {
            expect(messages[0]?.text).toBe(directPrompt)
            expect(messages.some((entry) => entry.role === 'tool' && entry.text === source)).toBe(true)
            expect(prompt).toContain(directFile)
            return { kind: 'answer', text: '启动命令来自工作区的 README。' }
          }
          if (prompt?.endsWith(createSvg)) {
            expect(
              messages.some((entry) => entry.role === 'assistant' && entry.text === '上手指南已保存。'),
            ).toBe(true)
            expect(prompt).toContain(`根据 README 编写中文上手指南，保存为 ${file}`)
            if (last?.role === 'user')
              return {
                kind: 'tools',
                text: '',
                calls: [
                  {
                    id: 'write-svg',
                    name: 'create_document',
                    args: JSON.stringify({ path: svgFile, content: svg }),
                  },
                ],
              }
            return { kind: 'answer', text: 'SVG 标识已保存。' }
          }
          if (prompt?.endsWith(edit)) {
            expect(prompt).toContain(svgFile)
            if (last?.role === 'user')
              return {
                kind: 'tools',
                text: '',
                calls: [{ id: 'read-config', name: 'read_file', args: JSON.stringify({ path: configFile }) }],
              }
            if (last?.role === 'tool' && last.id === 'read-config') {
              expect(last.text).toBe(originalConfig)
              return {
                kind: 'tools',
                text: '',
                calls: [
                  {
                    id: 'edit-config',
                    name: 'edit_file',
                    args: JSON.stringify({
                      path: configFile,
                      old_text: '"0.1.0"',
                      new_text: '"0.2.0"',
                    }),
                  },
                ],
              }
            }
            expect(last?.text).toBe(configFile)
            return { kind: 'answer', text: '配置已更新。' }
          }
          const direct = messages.find((entry) => entry.role === 'user')?.text.includes(directFile)
          if (last?.role === 'user') {
            expect(last.text).toContain(direct ? directPrompt : '根据 README 编写中文上手指南')
            return {
              kind: 'tools',
              text: '',
              calls: [{ id: 'read', name: 'read_file', args: '{"path":"README.md"}' }],
            }
          }
          if (last?.role === 'tool' && last.id === 'read') {
            expect(last.text).toBe(source)
            return {
              kind: 'tools',
              text: '',
              calls: [
                {
                  id: 'write',
                  name: 'create_document',
                  args: JSON.stringify({
                    path: direct ? directFile : file,
                    content: `# 上手指南\n\n${last.text}\n`,
                  }),
                },
              ],
            }
          }
          return { kind: 'answer', text: '上手指南已保存。' }
        },
      },
    }),
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      toolProvider: {
        provide: ['toolProvider'],
        apply(ctx) {
          ctx.provide('toolProvider', {
            forScope({ mode, directory }) {
              return mode === 'work' && directory === projectRoot
                ? [
                    {
                      readOnly: true,
                      catalog: [
                        { name: 'project_marker', description: '项目甲的示例扩展工具', parameters: {} },
                      ],
                      async execute() {
                        return '项目甲'
                      },
                    },
                  ]
                : []
            },
          } satisfies ToolProvider)
        },
      },
      modelProvider: {
        provide: ['modelProvider'],
        apply: (ctx) => {
          ctx.provide('modelProvider', provider)
        },
      },
    },
  })
  const nativePicker = new EventEmitter()
  let folderRequests = 0
  const server = webServer(runtime, 'apps/web/dist', settings, async (signal) => {
    folderRequests++
    if (folderRequests === 1) {
      await once(nativePicker, 'cancel', { signal })
      return null
    }
    if (folderRequests === 2) return join(project, 'README.md')
    return project
  })
  server.listen(0, '127.0.0.1')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const toolConfig = (await (await page.request.get(url + '/api/config')).json()) as RuntimeInfo
  expect(toolConfig.tools.map(({ name }) => name)).not.toContain('edit_file')
  expect(toolConfig.workTools?.map(({ name }) => name)).toContain('edit_file')
  await page.goto(url)
  const compose = page.getByRole('textbox', { name: '任务内容' })
  const modes = page.getByRole('navigation', { name: '工作模式' })
  const chatMode = modes.getByRole('button', { name: 'Chat', exact: true })
  const workMode = modes.getByRole('button', { name: 'Work', exact: true })
  await compose.fill('Chat 草稿')
  await workMode.click()
  await expect(workMode).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { name: '新建 Work 任务' })).toBeVisible()
  await openHistory(page)
  await expect(page.getByRole('navigation', { name: '任务记录' })).toBeVisible()
  await page.keyboard.press('Escape')
  await compose.fill(directPrompt)
  await chatMode.click()
  await expect(compose).toHaveValue('Chat 草稿')
  await workMode.click()
  await expect(compose).toHaveValue(directPrompt)
  const workspacePicker = page.getByRole('button', { name: /^选择工作区，当前/ })
  const workspaceMenu = page.getByRole('dialog', { name: '选择工作区' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(workspacePicker).toContainText('默认工作区')
  await workspacePicker.click()
  await expect(workspaceMenu.getByRole('textbox')).toHaveCount(0)
  const pickFolder = workspaceMenu.getByRole('button', { name: '选择文件夹…' })
  await pickFolder.click()
  await expect(workspaceMenu.getByRole('status')).toContainText('正在等待系统文件夹选择')
  await expect(pickFolder).toBeDisabled()
  const duplicatePick = await page.request.post(url + '/api/workspaces/pick', { data: {} })
  expect(duplicatePick.status()).toBe(409)
  nativePicker.emit('cancel')
  await expect(pickFolder).toBeEnabled()
  await expect(workspacePicker).toContainText('默认工作区')
  expect(runtime.workspaces?.list()).toHaveLength(1)
  await pickFolder.click()
  await expect(workspaceMenu.getByRole('alert')).toContainText('无法打开此目录')
  await pickFolder.click()
  await expect(workspacePicker).toContainText('项目甲')
  await expect(workspaceMenu).toBeHidden()
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.getByRole('button', { name: '打开运行详情' }).click()
  await page.getByRole('tab', { name: '可用工具' }).click()
  const availableTools = page.getByRole('list', { name: '可用工具' })
  await expect(availableTools.getByText('project_marker', { exact: true })).toBeVisible()
  await expect(availableTools.getByText('create_document', { exact: true })).toBeVisible()
  const toggleGoal = page.getByRole('button', { name: '跨轮目标', exact: true })
  const nextBudget = (goal: boolean) =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/context') &&
        Boolean(response.request().postDataJSON().draftGoal) === goal,
    )
  const activeBudget = nextBudget(true)
  await toggleGoal.click()
  await expect(availableTools.getByText('report_goal', { exact: true })).toBeVisible()
  const activeAnalysis = await (await activeBudget).json()
  const plainBudget = nextBudget(false)
  await toggleGoal.click()
  await expect(availableTools.getByText('report_goal', { exact: true })).toHaveCount(0)
  const plainAnalysis = await (await plainBudget).json()
  expect(activeAnalysis.tokens.toolDefinitions).toBeGreaterThan(plainAnalysis.tokens.toolDefinitions)
  expect(activeAnalysis.tokens.instructions).toBeGreaterThan(plainAnalysis.tokens.instructions)
  await page.getByRole('button', { name: '关闭运行详情' }).click()
  const directRequest = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/work'),
  )
  await compose.press('Enter')
  await expect(page.getByText('上手指南已保存。')).toBeVisible()
  await expect(page.getByRole('link', { name: '原对话' })).toHaveCount(0)
  expect(await readFile(join(project, directFile), 'utf8')).toContain(source)
  const direct = (await directRequest).postDataJSON() as DirectWorkRequest
  const workspaceId = runtime.workspaces!.list().find(({ name }) => name === '项目甲')?.id
  expect(direct.workspaceId).toBe(workspaceId)
  expect(runtime.sessions.get(direct.taskId)?.workspaceId).toBe(workspaceId)
  const conflict = await page.request.post(url + '/api/work', {
    data: { ...direct, workspaceId: runtime.workspaces!.defaultId },
  })
  expect(conflict.status()).toBe(409)
  await openHistory(page)
  await expect(
    page.getByRole('navigation', { name: '任务记录' }).getByRole('heading', { name: '项目甲' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  const directUrl = page.url()
  await compose.fill(question)
  await page.getByRole('button', { name: '上下文分析' }).click()
  const context = page.getByRole('dialog', { name: '上下文分析' })
  await expect(context.getByRole('meter', { name: '本次输入预算占用' })).toHaveAttribute('max', '380000')
  await expect(context.locator('dl > div').filter({ hasText: '对话历史' }).locator('dd')).toHaveText(
    '2 Token',
  )
  await page.keyboard.press('Escape')
  await compose.press('Enter')
  await expect(page.getByText('启动命令来自工作区的 README。')).toBeVisible()
  await expect(page).toHaveURL(directUrl)
  await expect(page.getByText(question, { exact: true })).toBeVisible()
  expect(runtime.sessions.get(direct.taskId)?.runs).toHaveLength(2)
  await chatMode.click()
  await workMode.click()
  await expect(page).toHaveURL(directUrl)
  await page.goBack()
  await expect(chatMode).toHaveAttribute('aria-pressed', 'true')
  await expect(workspacePicker).toContainText('默认工作区')
  await workspacePicker.click()
  await workspaceMenu.getByRole('button', { name: /^项目甲/ }).click()
  await compose.fill('根据 README 生成中文上手指南')
  await compose.press('Enter')
  await expect(page.getByText('方案已确认。')).toBeVisible()
  await expect(page.getByText('本轮只收到了推理用量，模型未提供摘要。')).toBeVisible()
  const original = page.url()
  await compose.fill(`文件名用 ${file}`)
  await compose.press('Enter')
  await expect(page.getByText('方案已确认。')).toHaveCount(2)
  const handoff = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/work'),
  )
  await page.getByRole('button', { name: '去 Work 执行' }).click()
  const request = await handoff
  const task = request.postDataJSON() as WorkRequest
  await expect(page.getByRole('heading', { name: 'Work 任务' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '任务说明' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '交付文件' })).toBeVisible()
  await expect(page.getByText('上手指南已保存。')).toBeVisible()
  const handoffRun = runtime.sessions.get(task.taskId)?.runs[0]
  expect(handoffRun?.events.some((event) => event.kind === 'usage' && event.phase === 'handoff')).toBe(true)
  const firstDelivery = await readFile(target, 'utf8')
  expect(firstDelivery).toContain(source)
  await page.getByRole('button', { name: `${file} 已新建`, exact: true }).click()
  const fileReview = page.getByRole('dialog', { name: file })
  await expect(fileReview.getByLabel('文件内容')).toHaveText(firstDelivery.trim())
  await expectDialogFrame(fileReview)
  await fileReview.getByRole('button', { name: /create_document/ }).click()
  await expect(fileReview.getByText('参数', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const duplicate = await page.request.post(request.url(), { data: task })
  expect(duplicate.status()).toBe(202)
  const handoffResult = await duplicate.json()
  expect(handoffResult).toMatchObject({ sessionId: task.taskId })
  expect(runtime.sessions.get(task.taskId)?.runs).toHaveLength(1)
  expect(runtime.sessions.get(task.taskId)?.workspaceId).toBe(workspaceId)
  const workUrl = page.url()
  await page.getByRole('button', { name: '上下文分析' }).click()
  await expect(context.getByText('模型可按需查回本任务及交接时的 Chat 原文。')).toBeVisible()
  await page.keyboard.press('Escape')
  await compose.fill(createSvg)
  await compose.press('Enter')
  await expect(page.getByText('SVG 标识已保存。')).toBeVisible()
  await expect(page).toHaveURL(workUrl)
  expect(await readFile(target, 'utf8')).toBe(firstDelivery)
  expect(await readFile(join(project, svgFile), 'utf8')).toBe(svg)
  expect(runtime.sessions.get(task.taskId)?.runs).toHaveLength(2)
  const retryHandoff = await page.request.post(request.url(), { data: task })
  expect(await retryHandoff.json()).toEqual(handoffResult)

  await compose.fill(edit)
  await compose.press('Enter')
  await expect(page.getByText('配置已更新。')).toBeVisible()
  await page
    .getByRole('button', { name: /查看 2 次工具调用/ })
    .filter({ hasText: 'edit_file' })
    .click()
  const editTrace = page.getByRole('complementary', { name: '运行详情' })
  await expect(editTrace.getByText('75 Token')).toBeVisible()
  await expect(editTrace.getByText('20 Token', { exact: true })).toHaveCount(3)
  await expect(editTrace.getByText('缓存输入', { exact: true })).toHaveCount(3)
  await page.getByRole('button', { name: '关闭运行详情' }).click()
  expect(await readFile(join(project, configFile), 'utf8')).toBe('{"version":"0.2.0"}\n')
  expect(await readFile(target, 'utf8')).toBe(firstDelivery)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByRole('heading', { name: '交付文件' })).toBeVisible()
  await expect(workMode).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(page.locator('.ha-work-task li code')).toHaveText([file, svgFile, configFile])
  await page.getByRole('button', { name: `${configFile} 已修改`, exact: true }).click()
  const editReview = page.getByRole('dialog', { name: configFile })
  const patch = editReview.getByRole('tabpanel', { name: '变更' })
  await expect(patch).toContainText('-{"version":"0.1.0"}')
  await expect(patch).toContainText('+{"version":"0.2.0"}')
  await editReview.getByRole('tab', { name: '文件内容' }).click()
  await expect(editReview.getByRole('tabpanel', { name: '文件内容' })).toHaveText('{"version":"0.2.0"}')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await editReview.getByRole('button', { name: '关闭' }).click()
  await expect(page.getByText(createSvg, { exact: true })).toBeVisible()
  await chatMode.click()
  await expect(page).toHaveURL(original)
  await workMode.click()
  await expect(page).toHaveURL(workUrl)
  await page.getByRole('link', { name: '原对话' }).click()
  await expect(page).toHaveURL(original)
  await expect(page.getByText('方案已确认。')).toHaveCount(2)
})

test.concurrent('默认 Chat 创建独立工作目录并在刷新后显示原路径', async ({ page, onTestFinished }) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-e2e-managed-')))
  const examples = join(root, 'notes')
  const managedWorkspaceRoot = join(root, '.lohu')
  await mkdir(examples)
  const runtime = await createRuntime({
    directory: examples,
    managedWorkspaceRoot,
    database: ':memory:',
    profile: 'scripted',
  })
  const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  onTestFinished(async () => {
    host.closeAllConnections()
    host.close()
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const url = `http://127.0.0.1:${(host.address() as AddressInfo).port}`
  await page.goto(url)
  const choose = page.getByRole('button', { name: /^选择工作区，当前/ })
  await expect(choose).toContainText('默认工作区')
  await choose.click()
  await expect(page.getByText('为新会话自动创建目录')).toBeVisible()
  await expect(page.getByRole('button', { name: /^notes/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '浏览目录' }).click()
  await expect(page).toHaveURL(/\?session=[a-f0-9-]+$/)
  const id = new URL(page.url()).searchParams.get('session')!
  const path = runtime.sessions.get(id)!.workspace!.directory
  expect(path.startsWith(managedWorkspaceRoot + '/')).toBe(true)
  expect(path.endsWith('/' + id)).toBe(true)
  await expect.poll(() => runtime.sessions.get(id)?.runs[0]?.status).toBe('answer')
  await page.reload()
  await openHistory(page)
  await expect(page.locator('.ha-nav-workspace')).toHaveAttribute('title', path)
  await expect(
    page.getByRole('navigation', { name: '会话记录' }).getByRole('heading', { name: '今天' }),
  ).toBeVisible()
  await page.getByRole('button', { name: '新建会话' }).click()
  await choose.click()
  await expect(page.getByRole('list', { name: '可选工作区' }).getByRole('listitem')).toHaveCount(2)
})

test('复制提问和回答的原始 Markdown', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  const prompt = '请说明如何运行这个示例。\n附上命令。'
  await page.getByRole('textbox', { name: '任务内容' }).fill(prompt)
  await page.getByRole('button', { name: '发送任务' }).click()
  await page.getByRole('button', { name: '复制提问' }).click()
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await expect.poll(clipboard).toBe(prompt)
  await page.getByRole('button', { name: '复制回答' }).click()
  await expect.poll(clipboard).toBe('在示例目录执行 `node index.mjs`，程序会打印今日笔记。无需安装依赖。')
})

test.concurrent('长会话只滚动消息列表，输入框保持在视口内', async ({ page }) => {
  await page.goto('/')
  const composer = page.getByRole('textbox', { name: '任务内容' })
  const prompt = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行笔记`).join('\n')
  await composer.fill(prompt)
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByRole('button', { name: '复制回答' })).toBeVisible()

  const messages = page.locator('.ha-content')
  const jump = page.getByRole('button', { name: '跳到最新消息' })
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await messages.evaluate((el) => el.scrollTo(0, 0))
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBe(viewport.height)
    await expect(composer).toBeInViewport({ ratio: 1 })
    await expect(jump).toBeInViewport({ ratio: 1 })
    const view = (await messages.boundingBox())!
    expect((await jump.boundingBox())!.y).toBeGreaterThanOrEqual(view.y + view.height)
    await jump.click()
    await expect(jump).toBeHidden()
    const remaining = await messages.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
    expect(Math.abs(remaining)).toBeLessThanOrEqual(1)
    await expect(composer).toBeInViewport({ ratio: 1 })
  }
})

test.concurrent('运行、回看、切换会话及刷新', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg')
  const favicon = await page.request.get('/favicon.svg')
  expect(favicon.ok()).toBe(true)
  expect(favicon.headers()['content-type']).toContain('image/svg+xml')
  await expect(page.getByRole('heading', { name: '开始新对话' })).toBeVisible()
  const workspacePicker = page.getByRole('button', { name: /^选择工作区，当前/ })
  await expect(workspacePicker).toContainText('默认工作区')
  const navigation = page.getByRole('complementary', { name: '会话导航' })
  const history = navigation.getByRole('navigation', { name: '会话记录' })
  await expect(history).toBeHidden()
  await expect(navigation).toHaveCSS('width', '68px')
  await expect(page.getByRole('heading', { name: '开始新对话' })).toHaveCSS('font-size', '26px')
  await openHistory(page, true)
  await expect(history).toBeVisible()
  await expect(navigation.locator('.ha-nav')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(navigation.getByRole('button', { name: '新建会话', exact: true })).toHaveCSS(
    'background-color',
    'rgb(135, 78, 254)',
  )
  await expect(page.getByRole('button', { name: 'Chat', pressed: true })).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  )
  await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(
    page.locator('.ha-composer-workspace').getByRole('button', { name: /^选择工作区，当前/ }),
  ).toBeVisible()
  const composerFrame = page.locator('.ha-composer')
  await expect(composerFrame).toHaveCSS('background-color', 'oklch(1 0 0)')
  await expect(composerFrame.locator('textarea')).toHaveCSS('font-size', '15px')
  await expect(composerFrame).toHaveCSS('border-top-left-radius', '21px')
  await expect(page.getByRole('complementary', { name: '运行详情' })).toHaveCount(0)
  const quickTask = page.getByRole('button', { name: '查看启动方式' })
  await expect(quickTask).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(quickTask.locator('svg')).toHaveCSS('color', 'rgb(98, 48, 206)')
  await quickTask.click()
  await expect(page.locator('main').getByText('node index.mjs', { exact: true })).toBeVisible()
  await expect(workspacePicker).toHaveCount(0)
  await expect(
    page.getByRole('navigation', { name: '会话记录' }).getByRole('heading', { name: '今天' }),
  ).toBeVisible()
  await expect(page.locator('.ha-answer').first()).toHaveCSS('font-size', '15px')
  await expect(page.locator('.ha-answer').first()).toHaveCSS('line-height', '26px')
  const first = page.url()
  const inspect = page.getByRole('button', { name: '查看 2 次工具调用' })
  await expect(inspect).toContainText('read_file')
  await expect(inspect).toHaveAttribute('aria-description', /已完成.*read_file/)
  const details = page.getByRole('complementary', { name: '运行详情' })
  await expect(details).toHaveCount(0)
  await inspect.click()
  await expect(inspect).toHaveAttribute('aria-expanded', 'true')
  await expect(inspect).toHaveCSS('background-color', 'rgb(240, 233, 255)')
  await expect(inspect.locator('strong')).toHaveCSS('color', 'rgb(80, 38, 170)')
  await expect(details.getByRole('tab', { name: '执行轨迹', selected: true })).toHaveCSS(
    'color',
    'rgb(98, 48, 206)',
  )
  await expect(details.getByText('返回最终回答')).toBeVisible()
  await expect(details.getByRole('tab', { name: '历史' })).toHaveCount(0)
  await details.getByRole('button', { name: /read_file/ }).click()
  await expect(details.getByText('# Field Notes', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '关闭运行详情' }).click()
  await expect(details).toHaveCount(0)
  await page.getByRole('button', { name: '收起会话导航' }).click()
  await expect(page.getByRole('navigation', { name: '会话记录' })).toBeHidden()
  await openHistory(page, true)
  await page.getByRole('button', { name: '新建会话', exact: true }).click()
  await expect(workspacePicker).toContainText('默认工作区')
  await expect(history.getByRole('button', { name: '这个项目怎么启动？', exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: '任务内容' }).fill('读取不存在的文件')
  await expect(composerFrame).toHaveCSS('border-top-color', 'rgb(135, 78, 254)')
  const send = page.getByRole('button', { name: '发送任务' })
  await expect(send).toHaveCSS('background-color', 'rgb(135, 78, 254)')
  await expect(send).toHaveCSS('border-top-left-radius', '50%')
  await send.click()
  await expect(page.getByText('工具错误：找不到指定路径', { exact: true }).first()).toBeVisible()
  await navigation.getByRole('button', { name: '全局搜索' }).click()
  const search = page.getByRole('dialog', { name: '全局搜索' }).getByRole('searchbox')
  await search.fill('怎么启动')
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(first)
  await page.reload()
  await expect(page.locator('main').getByText('node index.mjs', { exact: true })).toBeVisible()
  await expect(details).toHaveCount(0)
  await page.getByRole('button', { name: '打开运行详情' }).click()
  await details.getByRole('tab', { name: '执行轨迹' }).press('ArrowRight')
  await expect(details.getByRole('tab', { name: '可用工具' })).toHaveAttribute('aria-selected', 'true')
  await expect(inspect).toHaveAttribute('aria-expanded', 'false')
  await expect(details.getByText('search_text', { exact: true })).toBeVisible()
  await inspect.click()
  await expect(inspect).toHaveAttribute('aria-expanded', 'true')
  await expect(details.getByText('返回最终回答')).toBeVisible()
})
test('深色导航的图标提示向右展开，悬浮会话记录与操作菜单共用底色', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const tip = page.locator('[data-slot="tooltip-content"][data-open]')
  for (const name of ['打开会话导航', '定时任务', '设置']) {
    const button = page.getByRole('button', { name, exact: true })
    await button.hover()
    await expect(tip).toHaveText(name)
    await expect(tip).toHaveCSS('border-radius', '8px')
    await expect(tip).toHaveAttribute('data-side', 'right')
    await expect(tip).toBeInViewport({ ratio: 1 })
  }
  await openHistory(page)
  const panel = page.locator('.ha-history-panel')
  await expect(panel).toHaveCSS('border-radius', '16px')
  await expect(panel.locator('.ha-nav')).toHaveCSS('background-color', 'rgb(32, 38, 50)')
  await panel.getByRole('button', { name: '视图选项' }).click()
  const menu = page.getByRole('dialog', { name: '视图选项' })
  await expect(menu).toHaveCSS('background-color', 'rgb(32, 38, 50)')
  await expect(menu.getByRole('button', { name: '平铺显示' })).toHaveCSS('border-radius', '10px')
})

test('紧凑排版、编辑区与会话导航切换时保留草稿和单屏布局', async ({ page }) => {
  await page.goto('/')
  const input = page.getByRole('textbox', { name: '任务内容' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const history = page.getByRole('navigation', { name: '会话记录' })
  const layout = page.locator('.ha-layout')
  const draft = '请保留当前草稿'
  await input.fill(draft)
  const original = await input.boundingBox()
  await button('展开编辑').click()
  await expect(input).toBeFocused()
  expect((await input.boundingBox())!.height).toBeGreaterThan(original!.height)
  await input.press('Escape')
  await expect(button('展开编辑')).toHaveAttribute('aria-expanded', 'false')
  await expect(input).toHaveValue(draft)
  await input.press('Control+k')
  const panel = page.getByRole('dialog', { name: '全局搜索' })
  const search = panel.getByRole('searchbox')
  await expect(search).toBeFocused()
  await expectDialogFrame(panel)
  await expect(layout).toHaveAttribute('data-navigation', 'rail')
  await search.fill('没有这个会话-测试')
  await expect(panel.getByText('没有匹配的记录')).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await search.press('Escape')
  await expect(panel).toBeHidden()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(draft)
  await openHistory(page, true)
  await expect(layout).toHaveAttribute('data-navigation', 'pinned')
  await input.click()
  await expect(history).toBeVisible()
  await button('取消固定列表').click()
  await input.click()
  await expect(history).toBeHidden()
  await expect(button('最近会话')).toHaveCount(0)
  await expect(button('全局搜索')).toHaveCount(1)
  await button('设置').click()
  await page.getByRole('tab', { name: '主题', exact: true }).click()
  await expect(button('紧凑')).toHaveAttribute('aria-pressed', 'true')
  await button('标准').click()
  await expect(page.locator('.ha-reading-sample')).toHaveCSS('font-size', '16px')
  await expect(page.locator('.ha-reading-sample')).toHaveCSS('line-height', '26px')
  await button('紧凑').click()
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue(draft)
  await expect(input).toHaveCSS('font-size', '15px')
  for (const width of [1080, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 680 })
    await expect(input).toHaveCSS('font-size', width < 720 ? '16px' : '15px')
    await expect(input).toHaveValue(draft)
    await expect(button('发送任务')).toBeInViewport({ ratio: 1 })
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollHeight <= innerHeight &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
  }
})

test.concurrent('手机独立面板、主题与键盘退出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await openMobileSettings(page)
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await settings.getByRole('tab', { name: '主题' }).click()
  await settings.getByRole('button', { name: '深色', exact: true }).click()
  await expect(page.locator('[data-lohu-theme]')).toHaveAttribute('data-lohu-theme', 'dark')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '打开会话导航' })).toBeFocused()
  await page.getByRole('textbox', { name: '任务内容' }).fill('读取 README 并说明启动命令')
  const send = page.getByRole('button', { name: '发送任务' })
  await expect(send).toHaveCSS('background-color', 'rgb(135, 78, 254)')
  await send.click()
  await page.getByRole('button', { name: '查看 2 次工具调用' }).click()
  const details = page.getByRole('dialog', { name: '运行详情' })
  await expect(details.getByText('返回最终回答')).toBeVisible()
  await expect(details).toHaveCSS('background-color', 'rgb(32, 38, 50)')
  await expect(details).toHaveCSS('border-top-right-radius', '0px')
  await expect(details.locator('.ha-dialog-head')).toHaveCSS('border-bottom-color', 'rgb(56, 63, 75)')
  await details.getByRole('button', { name: /list_files/ }).click()
  await details.getByRole('button', { name: /read_file/ }).click()
  await page.setViewportSize({ width: 390, height: 560 })
  const scrolled = await details.evaluate((panel) => {
    panel.scrollTop = panel.scrollHeight
    return panel.scrollTop
  })
  expect(scrolled).toBeGreaterThan(0)
  await expect(details.getByRole('button', { name: '关闭', exact: true })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '打开运行详情' })).toBeFocused()
  await page.reload()
  await expect(page.locator('[data-lohu-theme]')).toHaveAttribute('data-lohu-theme', 'dark')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

const previewConfig = {
  profile: 'model',
  model: 'gpt-6.2-sol',
  modelProviders: [{ ...openAIProvider(), hasApiKey: true }],
  workspace: 'notes',
  tools: [],
} satisfies RuntimeInfo

test.concurrent('编辑草稿时保留百分比，切换会话或模型时清除旧估算', async ({ page, onTestFinished }) => {
  const gate = new EventEmitter()
  const draftsReady = once(gate, 'drafts')
  const sessionReady = once(gate, 'session')
  const modelReady = once(gate, 'model')
  onTestFinished(() => {
    for (const key of ['drafts', 'session', 'model']) gate.emit(key)
  })

  const { id } = (await (await page.request.post('/api/sessions', { data: {} })).json()) as { id: string }
  await page.route('**/api/sessions', (route) =>
    route.fulfill({ json: [{ id, title: '另一段对话', count: 0, status: null }] }),
  )
  await page.route('**/api/config', (route) => route.fulfill({ json: previewConfig }))
  await page.route('**/api/context', async (route) => {
    const { prompt, model, sessionId } = route.request().postDataJSON() as ContextPreviewRequest
    const changedModel = model !== previewConfig.model
    if (changedModel) await modelReady
    else if (sessionId) await sessionReady
    else if (prompt) await draftsReady
    const instructions = changedModel ? 700 : sessionId ? 500 : 100
    const draft = prompt.length * 100
    await route.fulfill({
      json: {
        contextWindow: 2_000,
        tokens: { instructions, draft, history: 0, toolDefinitions: 0, toolHistory: 0 },
        budget: {
          inputLimit: 1_000,
          estimatedInput: instructions + draft,
          retainedTurns: 0,
          summarizedTurns: 0,
          omittedTurns: 0,
          clippedToolResults: 0,
        },
      },
    })
  })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: '上下文分析' })
  const input = page.getByRole('textbox', { name: '任务内容' })
  await expect(trigger.getByText('10%', { exact: true })).toBeVisible()
  const firstRequest = page.waitForRequest(
    (req) => req.url().endsWith('/api/context') && req.postDataJSON().prompt === '甲',
  )
  await input.fill('甲')
  await expect(trigger).toHaveText('输入 10%')
  await firstRequest
  await input.fill('甲乙')
  await expect(trigger).toHaveText('输入 10%')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '上下文分析' })
  await expect(dialog.getByText('上次估算（更新中）')).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveAttribute('value', '100')
  gate.emit('drafts')
  await expect(trigger).toHaveText('输入 30%')
  await expect(dialog.getByText('下次请求预计输入')).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveAttribute('value', '300')
  await page.keyboard.press('Escape')
  await openHistory(page)
  await page.getByRole('navigation', { name: '会话记录' }).getByRole('button', { name: '另一段对话' }).click()
  await expect(trigger).toHaveText('上下文')
  gate.emit('session')
  await expect(trigger).toHaveText('输入 50%')
  await page.getByRole('button', { name: /选择模型，当前/ }).click()
  await page.getByRole('button', { name: 'GPT-6.2 Astra', exact: true }).click()
  await expect(trigger).toHaveText('上下文')
  gate.emit('model')
  await expect(trigger).toHaveText('输入 70%')
})

test.concurrent('在手机上查看上下文预览，随草稿更新并在请求失败后恢复', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.route('**/api/config', (route) => route.fulfill({ json: previewConfig }))
  let fail = false
  await page.route('**/api/context', (route) => {
    const { prompt } = route.request().postDataJSON() as ContextPreviewRequest
    if (fail) return route.fulfill({ status: 503 })
    const draft = prompt === '超出上限' ? 61_530 : prompt ? 7 : 0
    return route.fulfill({
      json: {
        contextWindow: prompt === '未知窗口' ? null : 1_050_000,
        tokens: { instructions: 5_098, toolDefinitions: 10_797, history: 2_397, toolHistory: 20_178, draft },
        budget:
          prompt === '未提供上限'
            ? undefined
            : {
                inputLimit: 96_000,
                historyLookup: 'session',
                estimatedInput: 38_470 + draft,
                retainedTurns: 2,
                summarizedTurns: prompt ? 1 : 0,
                omittedTurns: prompt ? 3 : 0,
                clippedToolResults: 1,
                summary: prompt ? [{ user: '保留的任务约束', answer: '已记录' }] : undefined,
              },
      },
    })
  })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: '上下文分析' })
  const dialog = page.getByRole('dialog', { name: '上下文分析' })
  await trigger.click()
  await expect(dialog.getByRole('meter')).toHaveAttribute('value', '38470')
  await expect(trigger).toHaveText('输入 40.1%')
  await expect(trigger).toHaveAttribute('aria-description', '占输入上限 40.1%')
  await expect(dialog.getByText('截短 1 条工具结果')).toBeVisible()
  await expect(dialog.getByText('保留 2 轮对话')).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveAttribute('max', '96000')
  await expect(dialog.getByRole('meter')).toHaveAttribute('aria-valuetext', '占输入上限 40.1%')
  const metric = (label: string) =>
    dialog
      .locator('dl > div')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('dd')
  await expect(metric('下次请求预计输入').getByText('38.47K Token')).toBeVisible()
  await expect(metric('Lohu 单次输入上限').getByText('96K Token')).toBeVisible()
  await expect(metric('模型上下文窗口').getByText('1.05M Token')).toBeVisible()
  await expect(
    dialog.getByText('剩余', { exact: false }).filter({ has: page.getByTitle('57,530 Token') }),
  ).toBeVisible()
  await expect(dialog).toHaveCSS('border-radius', '16px')
  await expect(dialog).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  fail = true
  await page.getByRole('textbox', { name: '任务内容' }).fill('读取说明')
  await trigger.click()
  await expect(dialog.getByRole('status')).toHaveText('暂时无法分析上下文。')
  fail = false
  await dialog.getByRole('button', { name: '重新分析' }).click()
  await expect(dialog.getByRole('meter')).toHaveAttribute('value', '38477')
  await expect(trigger.getByText('将精简历史')).toBeVisible()
  await expect(dialog.locator('dl > div').filter({ hasText: '当前草稿' }).locator('dd')).toHaveText('7 Token')
  await expect(dialog.getByTitle('96,000 Token').getByText('96K Token', { exact: true })).toBeVisible()
  await expect(dialog.getByTitle('1,050,000 Token').getByText('1.05M Token', { exact: true })).toBeVisible()
  await expect(dialog.getByText('省略 3 轮')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /压缩历史/ })).toHaveCount(0)
  await expect(dialog.getByText(/自动压缩可能额外消耗 Token/)).toBeVisible()
  await expect(dialog.getByText('模型可按需查回本会话的文字原文。')).toBeVisible()
  await dialog.getByRole('button', { name: '查看保留的对话摘录' }).click()
  await expect(dialog.getByText('保留的任务约束')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('textbox', { name: '任务内容' }).fill('未知窗口')
  await trigger.click()
  await expect(dialog.getByText('当前模型的上下文窗口未知')).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveAttribute('max', '96000')
  await page.keyboard.press('Escape')
  await page.getByRole('textbox', { name: '任务内容' }).fill('超出上限')
  await trigger.click()
  await expect(dialog.getByText('超出上限').filter({ has: page.getByTitle('4,000 Token') })).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveAttribute('aria-valuetext', '占输入上限 104.2%')
  await page.keyboard.press('Escape')
  await page.getByRole('textbox', { name: '任务内容' }).fill('未提供上限')
  await trigger.click()
  await expect(metric('Lohu 单次输入上限')).toHaveText('未提供')
  await expect(metric('模型上下文窗口').getByText('1.05M Token')).toBeVisible()
  await expect(dialog.getByRole('meter')).toHaveCount(0)
})

test.concurrent('设置中的 MCP 连接实时限制运行模式，并测试和显示工具列表', async ({
  page,
  onTestFinished,
}) => {
  const fixture = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer local-fixture') {
      res.writeHead(401).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const message = JSON.parse(Buffer.concat(chunks).toString()) as {
      id?: number
      method: string
      params?: { protocolVersion?: string }
    }
    if (message.id === undefined) {
      res.writeHead(202).end()
      return
    }
    const result =
      message.method === 'initialize'
        ? {
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'fixture', version: '1' },
          }
        : {
            tools: [
              {
                name: 'project_status',
                description: 'Read status',
                annotations: { readOnlyHint: true },
                inputSchema: { type: 'object' },
              },
            ],
          }
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  onTestFinished(() => {
    fixture.closeAllConnections()
    fixture.close()
  })
  const port = (fixture.address() as AddressInfo).port
  await page.goto('/')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('tab', { name: 'MCP 连接' }).click()
  await settings.getByRole('button', { name: '添加 MCP 连接' }).click()
  const transport = settings.getByRole('combobox', { name: '传输方式' })
  await chooseSetting(page, transport, 'stdio')
  await expect(settings.getByRole('textbox', { name: '启动命令' })).toBeVisible()
  await chooseSetting(page, transport, 'Streamable HTTP')
  await settings.getByRole('textbox', { name: '名称' }).fill('managed-fixture')
  await settings.getByRole('textbox', { name: '服务地址' }).fill(`http://127.0.0.1:${port}/mcp`)
  await settings
    .getByRole('textbox', { name: '请求头（JSON）' })
    .fill('{"Authorization":"Bearer local-fixture"}')
  const chatMode = settings.getByRole('button', { name: 'Chat', exact: true })
  await expect(chatMode).toHaveAttribute('aria-pressed', 'false')
  const save = settings.getByRole('button', { name: '保存', exact: true })
  await save.click()
  const row = settings.getByRole('listitem').filter({ hasText: 'managed-fixture' })
  await expect(row).toContainText('Work · 已启用')
  const publicConfig = await page.request.get('/api/extensions/mcp')
  expect(await publicConfig.text()).not.toContain('Bearer local-fixture')
  const chatTools = (await (await page.request.get('/api/tools?mode=chat')).json()) as RuntimeInfo['tools']
  const workTools = (await (await page.request.get('/api/tools?mode=work')).json()) as RuntimeInfo['tools']
  expect(chatTools.some(({ name }) => name === 'mcp_search_tools')).toBe(false)
  expect(workTools.some(({ name }) => name === 'mcp_search_tools')).toBe(true)
  await row.getByRole('button', { name: '测试连接' }).click()
  await expect(row.getByText('project_status', { exact: true })).toBeVisible()
  await expect(row).toContainText('声明只读')
  await row.getByRole('button', { name: '编辑', exact: true }).click()
  await chatMode.click()
  await expect(save).toBeDisabled()
  const names = settings.getByRole('textbox', { name: /信任的只读工具/ })
  await names.fill('project_status')
  await save.click()
  await expect(row).toContainText('Work / Chat')
  expect(await (await page.request.get('/api/tools?mode=chat')).text()).toContain('mcp_search_tools')
  await row.getByRole('button', { name: '编辑', exact: true }).click()
  await expect(names).toHaveValue('project_status')
  await chatMode.click()
  await save.click()
  await expect(row).toContainText('Work · 已启用')
  expect(await (await page.request.get('/api/tools?mode=chat')).text()).not.toContain('mcp_search_tools')
  await row.getByRole('button', { name: '停用' }).click()
  await expect(row).toContainText('已停用')
  const disabledTools = (await (
    await page.request.get('/api/tools?mode=work')
  ).json()) as RuntimeInfo['tools']
  expect(disabledTools.some(({ name }) => name === 'mcp_search_tools')).toBe(false)
})

test.concurrent('按工作区启停 Skill，并把启用项放入草稿', async ({ page, onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-e2e-skills-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const skill = join(directory, '.agents', 'skills', 'weekly-notes')
  await mkdir(skill, { recursive: true })
  await writeFile(
    join(skill, 'SKILL.md'),
    '---\nname: weekly-notes\ndescription: 汇总本周笔记\n---\n先阅读工作区。',
  )
  const registration = await page.request.post('/api/workspaces', { data: { directory } })
  expect(registration.status()).toBe(200)
  const { id, name } = (await registration.json()) as { id: string; name: string }
  await page.goto('/')
  await page.getByRole('button', { name: /^选择工作区，当前/ }).click()
  await page.getByRole('button', { name: new RegExp('^' + name) }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('tab', { name: 'Skills' }).click()
  const row = settings
    .getByRole('list', { name: '工作区 Skills' })
    .getByRole('listitem')
    .filter({ hasText: 'weekly-notes' })
  await expect(row).toContainText('已启用')
  const shared = settings.getByRole('list', { name: '全局 Skills' }).getByRole('listitem')
  await expect(shared).toContainText('shared-review')
  await expect(shared).toContainText('已启用')
  await expect(settings.getByRole('heading', { name: '插件 Skills' })).toBeVisible()
  await row.getByRole('button', { name: '停用' }).click()
  await expect(row).toContainText('已停用')
  await shared.getByRole('button', { name: '停用' }).click()
  await expect(shared).toContainText('已停用')
  expect(await (await page.request.get('/api/tools?mode=chat&workspaceId=' + id)).text()).not.toContain(
    'read_skill',
  )
  expect(await (await page.request.get('/api/tools?mode=chat')).text()).toContain('read_skill')
  await row.getByRole('button', { name: '启用' }).click()
  await row.getByRole('button', { name: '在对话中使用' }).click()
  const compose = page.getByRole('textbox', { name: '任务内容' })
  await expect(compose).toHaveValue('$weekly-notes ')
  await expect(compose).toBeFocused()
})

test.concurrent('Work 文件写入等待一次性确认，刷新后可以处理尚未批准的请求', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-e2e-approvals-'))
  const provider: ModelProvider = {
    current: () => ({
      service: {
        async decide(messages) {
          const last = messages.at(-1)
          if (last?.role === 'tool') return { kind: 'answer', text: '结束本轮。' }
          const path = last?.text.endsWith('拒绝用例')
            ? 'denied.md'
            : last?.text.endsWith('取消用例')
              ? 'cancelled.md'
              : 'review.md'
          return {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: 'file',
                name: 'create_document',
                args: JSON.stringify({ path, content: 'reviewed output' }),
              },
            ],
          }
        },
      },
    }),
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    toolApprovals: true,
    plugins: {
      modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', provider) },
    },
  })
  const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  onTestFinished(async () => {
    host.closeAllConnections()
    host.close()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const url = `http://127.0.0.1:${(host.address() as AddressInfo).port}`
  const confirmation = page.getByRole('region', { name: '需要确认' })
  const start = async (prompt: string) => {
    const id = crypto.randomUUID()
    const job = runtime.createWork({ taskId: id, prompt })
    await page.goto(url + '/?mode=work&session=' + id)
    await expect(confirmation).toBeVisible()
    await expect(page.locator('.ha-tool-progress')).toContainText('create_document待审批')
    await expect(page.getByText('正在思考', { exact: true })).toHaveCount(0)
    return job
  }

  const accepted = await start('生成文档')
  await expect(confirmation.getByRole('heading', { name: '需要确认' })).toHaveCSS('color', 'rgb(145, 83, 10)')
  await expect(confirmation.getByText('review.md', { exact: true })).toBeVisible()
  await expect(readFile(join(directory, 'review.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  await page.reload()
  await confirmation.getByRole('button', { name: '允许一次' }).click()
  await accepted.done
  expect(await readFile(join(directory, 'review.md'), 'utf8')).toBe('reviewed output')

  const denied = await start('拒绝用例')
  await confirmation.getByRole('button', { name: '拒绝' }).click()
  await denied.done
  await expect(readFile(join(directory, 'denied.md'))).rejects.toMatchObject({ code: 'ENOENT' })

  const cancelled = await start('取消用例')
  await page.getByRole('button', { name: '停止运行' }).click()
  await cancelled.done
  await expect(confirmation).toHaveCount(0)
  await expect(page.locator('.ha-tool-progress')).toContainText('create_document已停止')
  await expect(readFile(join(directory, 'cancelled.md'))).rejects.toMatchObject({ code: 'ENOENT' })
})

test.concurrent('长 Work 自动执行 21 步，服务重启后仍可继续同一轮', async ({ page, onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-e2e-work-resume-'))
  const inFlight = new EventEmitter()
  const filenames = ['progress.md', 'report.md']
  const progress = Array.from({ length: 19 }, (_, index) => `待核对条目 ${index + 1}`).join('\n')
  const modelSelections: [string | undefined, string | undefined][] = []
  let interrupt = false
  async function startHost() {
    const runtime = await createRuntime({
      directory,
      database: join(directory, 'sessions.sqlite'),
      profile: 'model',
      toolApprovals: true,
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply(ctx) {
            ctx.provide('modelProvider', {
              current(name, options) {
                modelSelections.push([name, options?.reasoningEffort])
                return {
                  name: name ?? 'fixture-default',
                  reasoningEffort: options?.reasoningEffort,
                  service: {
                    async decide(messages, _tools, signal) {
                      const results = messages.filter((message) => message.role === 'tool')
                      const completed = results.length
                      if (interrupt && completed === 12) {
                        const aborted = once(signal, 'abort')
                        inFlight.emit('reached')
                        await aborted
                        signal.throwIfAborted()
                      }
                      if (completed === 21) return { kind: 'answer', text: '21 步已完成。' }
                      const path = completed === 20 ? filenames[1] : filenames[0]
                      const write = completed === 0 || completed === 20
                      return {
                        kind: 'tools',
                        text: '',
                        calls: [
                          {
                            id: `tool-${completed}`,
                            name: write ? 'create_document' : 'read_file',
                            args: JSON.stringify(
                              write
                                ? { path, content: completed === 0 ? progress : '已完成第 21 步' }
                                : { path, start_line: completed, line_count: 1 },
                            ),
                          },
                        ],
                      }
                    },
                  },
                }
              },
            } satisfies ModelProvider)
          },
        },
      },
    })
    const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return {
      runtime,
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      async close() {
        const closed = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await Promise.all([closed, runtime.close()])
      },
    }
  }
  let host = await startHost()
  onTestFinished(async () => {
    await host.close()
    await rm(directory, { recursive: true, force: true })
  })
  const path = (taskId: string) => '/?mode=work&session=' + taskId
  const startWork = (taskId: string, workspaceId?: string) =>
    host.runtime.createWork({
      taskId,
      workspaceId,
      prompt: '执行 21 步并交付报告',
      model: 'fixture-original',
      reasoningEffort: 'high',
    })
  const resume = page.getByRole('button', { name: '继续执行', exact: true })
  const confirmation = page.getByRole('region', { name: '需要确认' })
  const approveWrite = async (file: string) => {
    await expect(confirmation.getByText(file, { exact: true })).toBeVisible()
    await confirmation.getByRole('button', { name: '允许一次', exact: true }).click()
  }
  const checkDelivery = async (taskId: string, runId: string, workspace: string) => {
    await expect(page.getByText('21 步已完成。')).toBeVisible()
    const progress = page.locator('.ha-tool-progress')
    await expect(progress.locator('.ha-tool-progress-row:visible')).toHaveCount(3)
    await progress.locator('summary').click()
    await expect(progress.locator('.ha-tool-progress-row:visible')).toHaveCount(21)
    await expect(resume).toHaveCount(0)
    expect(await readFile(join(workspace, filenames[1]), 'utf8')).toBe('已完成第 21 步')
    const runs = host.runtime.sessions.get(taskId)?.runs ?? []
    expect(runs.map(({ id, status }) => ({ id, status }))).toEqual([{ id: runId, status: 'answer' }])
    const results = runs[0].events.filter((event) => event.kind === 'result')
    expect(results.map(({ id }) => id)).toEqual(Array.from({ length: 21 }, (_, index) => `tool-${index}`))
    expect(results.flatMap((event) => (event.change ? [event.change.path] : []))).toEqual(filenames)
    return runs[0].events
  }

  const automaticTask = crypto.randomUUID()
  const automatic = startWork(automaticTask)
  await page.goto(host.url + path(automaticTask))
  await approveWrite(filenames[0])
  await approveWrite(filenames[1])
  const automaticEvents = await checkDelivery(automaticTask, automatic.id, directory)
  expect(automaticEvents.some(({ kind }) => kind === 'paused' || kind === 'resumed')).toBe(false)

  const workspace = join(directory, 'restart')
  await mkdir(workspace)
  const registered = await host.runtime.workspaces!.add(workspace)
  const taskId = crypto.randomUUID()
  interrupt = true
  const reached = once(inFlight, 'reached')
  const initial = startWork(taskId, registered.id)
  await page.goto(host.url + path(taskId))
  await approveWrite(filenames[0])
  await reached
  const firstCursor = host.runtime.sessions.get(taskId)!.cursor
  await host.close()

  interrupt = false
  host = await startHost()
  await page.goto(host.url + path(taskId))
  await expect(page.getByText('服务已重启，Work 可以从已保存的进度继续。')).toBeVisible()
  const route = `${host.url}/api/sessions/${taskId}/runs/${initial.id}`
  expect((await page.request.post(`${route}/resume`, { data: { cursor: firstCursor } })).status()).toBe(409)
  await resume.click()
  await approveWrite(filenames[1])
  await checkDelivery(taskId, initial.id, workspace)
  expect(modelSelections.filter(([name]) => name === 'fixture-original')).toEqual(
    Array.from({ length: 3 }, () => ['fixture-original', 'high']),
  )
})

test('Chat 仅提供问答和交接，在输入框和运行详情里都没有授权开关', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByPlaceholder(/在这里查资料、写草稿/)).toBeVisible()
  const permissions = page.getByRole('button', { name: /^(对话|任务)权限/ })
  await expect(page.getByRole('textbox', { name: '任务内容' })).toBeVisible()
  await expect(permissions).toHaveCount(0)
  await page.getByRole('button', { name: '查看启动方式', exact: true }).click()
  await expect(page.locator('.ha-answer')).toContainText('node index.mjs')
  await expect(page.getByRole('button', { name: '去 Work 执行' })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '打开运行详情' }).click()
  await expect(page.locator('.ha-inspector')).toBeVisible()
  await expect(permissions).toHaveCount(0)
})

test.concurrent('Work 独立审批与额外目录随任务恢复，新任务沿用创建时的默认权限', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-e2e-desktop-access-'))
  const extra = await realpath(await mkdtemp(join(tmpdir(), 'lohu-e2e-grant-')))
  const calls: string[] = []
  const closeHosts: (() => Promise<void>)[] = []
  onTestFinished(async () => {
    await Promise.all(closeHosts.map((close) => close()))
    await rm(directory, { recursive: true, force: true })
    await rm(extra, { recursive: true, force: true })
  })
  const computer = 'computer_list_apps'
  const external = 'external_fixture'
  const modelSettings = await openModelSettings(join(directory, 'models.json'))
  await modelSettings.save({ apiKey: 'fixture-key' })
  const toolProvider: ToolProvider = {
    forScope: ({ mode }) => [
      {
        readOnly: mode === 'chat',
        catalog: (mode === 'chat' ? [external] : [computer, external]).map((name) => ({
          name,
          description: name,
          parameters: {},
        })),
        approval: ({ name }) =>
          name === computer
            ? { kind: 'computer', tool: name }
            : { kind: 'mcp', server: 'fixture', tool: name },
        async execute({ name }) {
          calls.push(name)
          return 'Executed'
        },
      },
    ],
  }
  const provider: ModelProvider = {
    current: () => ({
      name: 'gpt-6.2-sol',
      service: {
        async decide(messages) {
          const last = messages.at(-1)
          if (last?.role === 'tool') return { kind: 'answer', text: '结束本轮。' }
          if (last?.text.endsWith('交付到额外目录'))
            return {
              kind: 'tools',
              text: '',
              calls: [
                {
                  id: 'delivery',
                  name: 'create_document',
                  args: JSON.stringify({ path: join(extra, 'delivery.md'), content: 'ready' }),
                },
              ],
            }
          if (last?.text.endsWith('写文件并执行命令'))
            return {
              kind: 'tools',
              text: '',
              calls: [
                {
                  id: 'file',
                  name: 'create_document',
                  args: JSON.stringify({ path: 'report.txt', content: 'done' }),
                },
                { id: 'command', name: 'run_command', args: JSON.stringify({ command: 'node -p "1+2"' }) },
              ],
            }
          const name = last?.text.endsWith('外部调用') ? external : computer
          return {
            kind: 'tools',
            text: '',
            calls: [name, name].map((tool, index) => ({ id: `call-${index}`, name: tool, args: '{}' })),
          }
        },
      },
    }),
  }
  async function serve() {
    const runtime = await createRuntime({
      directory,
      profile: 'model',
      database: join(directory, 'tasks.sqlite'),
      toolApprovals: true,
      computerAccess: await openComputerAccess(join(directory, 'computer-access.json')),
      plugins: {
        modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', provider) },
        toolProvider: {
          provide: ['toolProvider'],
          apply(ctx) {
            const commands = createCommandTools()
            ctx.effect(() => () => commands.close())
            ctx.provide('toolProvider', {
              forScope: (scope) => [...toolProvider.forScope(scope), ...commands.forScope(scope)],
            } satisfies ToolProvider)
          },
        },
      },
    })
    const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'), modelSettings)
    host.listen(0, '127.0.0.1')
    await once(host, 'listening')
    async function close() {
      if (!host.listening) return
      const done = once(host, 'close')
      host.close()
      host.closeAllConnections()
      await Promise.all([runtime.close(), done])
    }
    closeHosts.push(close)
    return { runtime, url: `http://127.0.0.1:${(host.address() as AddressInfo).port}`, close }
  }
  const confirmation = page.getByRole('region', { name: '需要确认' })
  async function start(host: Awaited<ReturnType<typeof serve>>, prompt: string) {
    const id = crypto.randomUUID()
    const job = host.runtime.createWork({ taskId: id, prompt })
    await page.goto(`${host.url}/?mode=work&session=${id}`)
    return { id, job }
  }

  const firstHost = await serve()
  const first = await start(firstHost, '桌面调用')
  const otherId = crypto.randomUUID()
  const other = firstHost.runtime.createWork({ taskId: otherId, prompt: '另一个桌面调用' })
  await expect
    .poll(() => firstHost.runtime.sessions.get(otherId)?.runs[0].events.some((e) => e.kind === 'approval'))
    .toBe(true)
  await expect(confirmation.getByRole('button', { name: '始终允许桌面操作' })).toBeVisible()
  expect(calls).toEqual([])
  await confirmation.getByRole('button', { name: '始终允许桌面操作' }).click()
  await first.job.done
  expect(calls).toEqual([computer, computer])
  expect(firstHost.runtime.workAccess).toBe('ask')
  expect(firstHost.runtime.sessions.get(first.id)?.workPermissions?.access).toBe('desktop')
  expect(firstHost.runtime.sessions.get(otherId)?.runs[0].status).toBe('running')
  const taskButton = page.getByRole('button', { name: /^任务权限，当前为/ })
  const permissions = page.getByRole('dialog', { name: '任务权限', exact: true })
  await taskButton.click()
  await expectDialogFrame(permissions)
  await expect(permissions.getByRole('combobox', { name: '文件与命令权限' })).toHaveCSS(
    'border-radius',
    '12px',
  )
  await permissions.getByRole('textbox', { name: '额外可写目录' }).fill(extra)
  await permissions.getByRole('button', { name: '保存', exact: true }).click()
  await expect(permissions).toBeHidden()
  firstHost.runtime.cancel(other.id)
  await other.done
  await firstHost.close()

  const restarted = await serve()
  const resumed = restarted.runtime.start(first.id, '重启后的桌面调用')
  await page.goto(restarted.url + '/?mode=work&session=' + first.id)
  await resumed.done
  await expect(page.getByText('结束本轮。', { exact: true })).toHaveCount(2)
  await taskButton.click()
  await expect(permissions.getByRole('combobox', { name: '工具审批' })).toContainText('仅桌面免确认')
  await expect(permissions.getByRole('textbox', { name: '额外可写目录' })).toHaveValue(extra)
  await permissions.getByRole('button', { name: '取消', exact: true }).click()
  expect(
    restarted.runtime.sessions.get(first.id)?.runs[1].events.some((event) => event.kind === 'approval'),
  ).toBe(false)

  const foreign = await start(restarted, '外部调用')
  await expect(confirmation).toBeVisible()
  await expect(confirmation.getByRole('button', { name: '始终允许桌面操作' })).toHaveCount(0)
  const foreignApproval = restarted.runtime.sessions
    .get(foreign.id)
    ?.runs[0].events.find((event) => event.kind === 'approval')?.approval
  const rejected = await page.request.post(
    `${restarted.url}/api/sessions/${foreign.id}/approvals/${foreignApproval?.id}`,
    {
      data: { allow: true, always: true },
    },
  )
  expect(rejected.status()).toBe(409)

  const chatId = restarted.runtime.createSession()
  const chat = restarted.runtime.start(chatId, '外部调用')
  const chatRequests = () =>
    restarted.runtime.sessions.get(chatId)!.runs[0].events.filter((event) => event.kind === 'approval')
  await expect.poll(() => chatRequests().length).toBe(1)

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  const access = settings.getByRole('combobox', { name: '新 Work 任务的默认权限' })
  await expect(access).toContainText('每次询问')
  await chooseSetting(page, access, '完全访问')
  await expect(access).toContainText('完全访问')
  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(confirmation).toBeVisible()
  await page.setViewportSize({ width: 390, height: 780 })
  await page.getByRole('button', { name: '打开运行详情' }).click()
  await page
    .locator('.ha-inspector')
    .getByRole('button', { name: /^任务权限，当前为/ })
    .click()
  await chooseSetting(page, permissions.getByRole('combobox', { name: '工具审批' }), '完全访问')
  await permissions.getByRole('button', { name: '保存', exact: true }).click()
  await expect(permissions).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await foreign.job.done
  expect(calls).toEqual([computer, computer, computer, computer, external, external])
  const events = restarted.runtime.sessions.get(foreign.id)!.runs[0].events
  expect(events.filter((event) => event.kind === 'approval')).toHaveLength(1)
  expect(events).toContainEqual(
    expect.objectContaining({
      kind: 'approval-decision',
      allow: true,
      notice: { code: 'WORK_ACCESS_APPROVED' },
    }),
  )
  expect(restarted.runtime.decideApproval(chatId, chatRequests()[0]!.approval.id, false)).toBe(true)
  await expect.poll(() => chatRequests().length).toBe(2)
  await page.goto(restarted.url + '/?session=' + chatId)
  await expect(confirmation).toBeVisible()
  await expect(page.getByRole('button', { name: /对话权限|始终允许/ })).toHaveCount(0)
  await confirmation.getByRole('button', { name: '允许一次', exact: true }).click()
  await expect(confirmation).toHaveCount(0)
  await chat.done
  expect(calls).toEqual([computer, computer, computer, computer, external, external, external])
  await restarted.close()

  const full = await serve()
  await page.setViewportSize({ width: 1060, height: 780 })
  const report = await start(full, '写文件并执行命令')
  await expect(page.getByText('结束本轮。', { exact: true })).toBeVisible()
  expect(await readFile(join(directory, 'report.txt'), 'utf8')).toBe('done')
  const results = full.runtime.sessions.get(report.id)!.runs[0].events
  expect(results.some((event) => event.kind === 'approval')).toBe(false)
  const command = results.find((event) => event.kind === 'result' && event.id === 'command')
  expect(JSON.parse(command!.text)).toMatchObject({ exitCode: 0, output: expect.stringContaining('3') })

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(access).toContainText('完全访问')
  await chooseSetting(page, access, '每次询问')
  await expect(access).toContainText('每次询问')
  expect(full.runtime.computerAccess).toBe('ask')
  expect(full.runtime.sessions.get(report.id)?.workPermissions?.access).toBe('full')

  await start(full, '撤销后的桌面调用')
  await expect(confirmation).toBeVisible()
  expect(calls).toEqual([computer, computer, computer, computer, external, external, external])

  await page.goto(full.url + '/?mode=work')
  await taskButton.click()
  await expect(permissions.getByRole('combobox', { name: '工具审批' })).toContainText('每次询问')
  await chooseSetting(page, permissions.getByRole('combobox', { name: '工具审批' }), '完全访问')
  const folders = permissions.getByRole('textbox', { name: '额外可写目录' })
  await folders.fill('relative-folder')
  await permissions.getByRole('button', { name: '保存', exact: true }).click()
  await expect(permissions.getByRole('alert')).toContainText('绝对路径')
  await folders.fill(extra)
  await permissions.getByRole('button', { name: '保存', exact: true }).click()
  await expect(permissions).toBeHidden()
  await page.getByRole('textbox', { name: '任务内容' }).fill('交付到额外目录')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByText('结束本轮。', { exact: true })).toBeVisible()
  expect(await readFile(join(extra, 'delivery.md'), 'utf8')).toBe('ready')
  const created = full.runtime.sessions.get(new URL(page.url()).searchParams.get('session')!)
  expect(created?.runs[0].events.some((e) => e.kind === 'approval')).toBe(false)
  expect(created?.workPermissions).toEqual({ access: 'full', writableDirectories: [extra] })
})

test.concurrent('从插件设置导入并启用标准包，组件随启停生效', async ({ page, onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-e2e-plugins-'))
  const source = join(directory, 'portable')
  const skill = join(source, 'skills', 'release-guide')
  const globalSkill = join(directory, 'global-skills', 'release-guide')
  await Promise.all([mkdir(skill, { recursive: true }), mkdir(globalSkill, { recursive: true })])
  await writeFile(
    join(source, 'plugin.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'release-notes',
    }),
  )
  await writeFile(
    join(source, 'mcp.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: { service: { type: 'streamable-http', url: 'http://127.0.0.1:1/mcp' } },
    }),
  )
  await writeFile(
    join(skill, 'SKILL.md'),
    '---\nname: release-guide\ndescription: 整理发布说明\n---\nRead release changes.',
  )
  await writeFile(
    join(globalSkill, 'SKILL.md'),
    '---\nname: release-guide\ndescription: 本地发布说明\n---\nReview project changes.',
  )
  const plugins = await openPluginSettings(join(directory, 'plugins.json'), join(directory, 'plugin-data'))
  const skills = await openSkillSettings(
    join(directory, 'skill-settings.json'),
    join(directory, 'global-skills'),
    plugins.skillRoots,
  )
  const mcp = await openMcpSettings(join(directory, 'local-mcp.json'), false, plugins.mcpServers)
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      skillProvider: skillsPlugin(skills.catalog),
      toolProvider: mcpPlugin(mcp.controller),
    },
  })
  const host = webServer(
    runtime,
    join(process.cwd(), 'apps/web/dist'),
    undefined,
    async (_signal, _locale, purpose) => {
      expect(purpose).toBe('plugin')
      return source
    },
    { plugins, skills, mcp },
  )
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  onTestFinished(async () => {
    host.closeAllConnections()
    host.close()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const url = `http://127.0.0.1:${(host.address() as AddressInfo).port}`
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(url)
  await openMobileSettings(page)
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('tab', { name: '插件' }).click()
  await settings.getByRole('button', { name: '从文件夹导入' }).click()
  const row = settings.getByRole('listitem').filter({ hasText: '已停用' })
  await expect(row).toContainText('release-notes/service')
  expect(await (await page.request.get(url + '/api/tools?mode=chat')).text()).not.toContain('mcp_call_tool')
  await row.getByRole('button', { name: '启用' }).click()
  await expect(settings.getByText('已启用', { exact: true })).toBeVisible()
  await settings.getByRole('tab', { name: 'Skills' }).click()
  const globalGuide = settings.getByRole('list', { name: '全局 Skills' }).getByRole('listitem')
  const pluginGuide = settings.getByRole('list', { name: '插件 Skills' }).getByRole('listitem')
  await expect(globalGuide).toContainText('release-guide')
  await expect(globalGuide.getByRole('button', { name: '停用' })).toBeVisible()
  await expect(pluginGuide).toContainText('release-guide')
  await expect(pluginGuide).toContainText('被同名 Skill 覆盖')
  await expect(pluginGuide.getByRole('button', { name: '启用' })).toHaveCount(0)
  await settings.getByRole('tab', { name: 'MCP 连接' }).click()
  const connection = settings.getByRole('listitem').filter({ hasText: 'release-notes/service' })
  await expect(connection).toContainText('Work · 已启用')
  await connection.getByRole('button', { name: '可用模式' }).click()
  await settings.getByRole('button', { name: 'Chat', exact: true }).click()
  await settings.getByRole('textbox', { name: /信任的只读工具/ }).fill('status')
  await settings.getByRole('button', { name: '保存', exact: true }).click()
  await expect(connection).toContainText('Work / Chat')
  expect(await (await page.request.get(url + '/api/tools?mode=chat')).text()).toContain('mcp_call_tool')
  await connection.getByRole('button', { name: '可用模式' }).click()
  await settings.getByRole('button', { name: 'Chat', exact: true }).click()
  await settings.getByRole('button', { name: '保存', exact: true }).click()
  await expect(connection).toContainText('Work · 已启用')
  expect(await (await page.request.get(url + '/api/tools?mode=chat')).text()).not.toContain('mcp_call_tool')
  await settings.getByRole('tab', { name: '插件' }).click()
  await settings.getByRole('button', { name: '停用' }).click()
  await expect(settings.getByText('已停用', { exact: true })).toBeVisible()
  expect(await (await page.request.get(url + '/api/tools?mode=work')).text()).not.toContain('mcp_call_tool')
  await settings.getByRole('tab', { name: 'Skills' }).click()
  await expect(pluginGuide).toHaveCount(0)
  await expect(globalGuide).toContainText('release-guide')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

async function openModelFixture(...extra: ModelAdapter[]) {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-model-choice-'))
  const requests: string[] = []
  const adapter = openAIProvider({
    async fetch(_url, init) {
      const { model, stream } = await new Response(init?.body).json()
      requests.push(model)
      const response = {
        status: 'completed',
        output: [
          {
            type: 'message',
            id: 'msg_fixture',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: '来自 ' + model, annotations: [] }],
          },
        ],
      }
      return stream
        ? responsesResult(response)
        : Response.json({ ...response, usage: { input_tokens: 510, output_tokens: 20, total_tokens: 530 } })
    },
  })
  const settings = await openModelSettings(join(directory, 'settings.json'), [adapter, ...extra])
  await settings.save({ apiKey: 'fixture' })
  for (const { id } of extra) await settings.save({ provider: id, apiKey: 'fixture' })
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: settings.modelProvider },
  })
  const server = webServer(runtime, 'apps/web/dist', settings)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    runtime,
    settings,
    requests,
    origin: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    async close() {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

test('手动压缩仅通过 /compact 触发一次模型请求，等待期间可切换会话并保留草稿', async ({
  page,
  onTestFinished,
}) => {
  const fixture = await openModelFixture()
  const { runtime, requests, origin } = fixture
  const gate = new EventEmitter()
  const ready = once(gate, 'ready')
  onTestFinished(async () => {
    gate.emit('ready')
    await fixture.close()
  })
  const id = runtime.createSession()
  for (const prompt of ['确定设计。'.repeat(700), '继续完善']) {
    const run = runtime.sessions.begin(id, 'model', prompt)
    runtime.sessions.append(run, { kind: 'answer', text: '保留浅色导航' })
  }
  await page.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.2-sol'))
  await page.route('**/api/sessions/*/compact', async (route) => {
    await ready
    await route.continue()
  })
  await page.goto(origin + '/?session=' + id)
  const input = page.getByRole('textbox', { name: '任务内容' })
  const send = page.getByRole('button', { name: '发送任务' })
  const context = page.getByRole('button', { name: '上下文分析' })
  const panel = page.getByRole('dialog', { name: '上下文分析' })
  await input.fill('/compact')
  await context.click()
  await expect(panel.getByRole('meter')).toBeVisible()
  await expect(panel.getByRole('button', { name: /压缩历史/ })).toHaveCount(0)
  expect(requests).toEqual([])
  await page.keyboard.press('Escape')
  await input.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '正在压缩历史' })).toBeVisible()
  await input.fill('压缩期间的新草稿')
  await expect(send).toBeDisabled()
  await page.getByRole('button', { name: '新建会话', exact: true }).click()
  await input.fill('另一份草稿')
  await expect(send).toBeEnabled()
  await page.goBack()
  await expect(input).toHaveValue('压缩期间的新草稿')
  await expect(send).toBeDisabled()
  await context.click()
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('button', { name: /压缩历史/ })).toHaveCount(0)
  gate.emit('ready')
  await expect(panel.getByText(/手动压缩/)).toBeVisible()
  await expect(panel.getByText('530 Token')).toBeVisible()
  await panel.getByRole('button', { name: '查看模型摘要' }).click()
  await expect(panel.getByText('来自 gpt-6.2-sol')).toBeVisible()
  await expect(input).toHaveValue('压缩期间的新草稿')
  await page.keyboard.press('Escape')
  await input.fill('/compact')
  await input.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '当前没有可进一步压缩的历史。' })).toBeVisible()
  expect(requests).toEqual(['gpt-6.2-sol'])
})

test('移除模型连接后跨页阻止误发，历史记录和草稿保留到重新选择', async ({ page, onTestFinished }) => {
  const fixture = await openModelFixture()
  onTestFinished(() => fixture.close())
  const { origin, settings, requests, runtime } = fixture
  await page.goto(origin)
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  const input = page.getByRole('textbox', { name: '任务内容' })
  const send = page.getByRole('button', { name: '发送任务' })
  await picker.click()
  await page.getByRole('button', { name: 'GPT-6.2 Sol', exact: true }).click()
  await input.fill('保留原对话')
  await send.click()
  await expect(page.locator('.ha-answer')).toHaveText('来自 gpt-6.2-sol')
  await input.fill('先不要发送')
  const previous = new URL(page.url()).searchParams.get('session')!
  const admin = await page.context().newPage()
  await admin.goto(origin)
  await admin.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = admin.getByRole('dialog', { name: '设置', exact: true })
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await dialog.getByRole('button', { name: '管理 OpenAI' }).click()
  const remove = dialog.getByRole('button', { name: '移除连接' })
  await remove.click()
  const confirm = dialog.getByRole('group', { name: '移除连接' })
  await expect(confirm).toContainText('定时任务')
  await confirm.getByRole('button', { name: '取消' }).click()
  expect(settings.public().hasApiKey).toBe(true)
  await remove.click()
  await confirm.getByRole('button', { name: '移除连接' }).click()
  await expect(dialog.getByRole('button', { name: '配置 OpenAI' })).toBeVisible()
  await admin.keyboard.press('Escape')
  await expect(admin.getByRole('button', { name: '选择模型', exact: true })).toBeVisible()
  await page.bringToFront()
  await expect(page.getByRole('alert')).toContainText('gpt-6.2-sol')
  await expect(send).toBeDisabled()
  await input.press('Enter')
  await expect(input).toHaveValue('先不要发送')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('重新选择模型')
  await expect(page.locator('.ha-answer')).toHaveText('来自 gpt-6.2-sol')
  await expect(input).toHaveValue('先不要发送')
  await expect(send).toBeDisabled()
  expect(runtime.sessions.get(previous)!.runs).toHaveLength(1)
  await page.getByRole('button', { name: '选择模型', exact: true }).click()
  const local = page.getByRole('button', { name: '本地测试模式', exact: true })
  await expect(local).toHaveAttribute('aria-pressed', 'false')
  await local.click()
  await expect(send).toBeEnabled()
  await expect(input).toHaveValue('先不要发送')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(admin.getByRole('button', { name: '选择模型', exact: true })).toBeVisible()
  await send.click()
  await expect.poll(() => runtime.sessions.get(previous)!.runs.at(-1)?.profile).toBe('scripted')
  expect(requests).toEqual(['gpt-6.2-sol'])
})

test('手填列表改动后提示重选，保留自定义 ID 和其他服务商的同名模型', async ({ page, onTestFinished }) => {
  const fixture = await openModelFixture()
  onTestFinished(() => fixture.close())
  const { settings, origin } = fixture
  await settings.save({
    provider: 'custom',
    name: '项目网关',
    auth: 'none',
    baseURL: 'https://example.test/v1',
    modelIds: ['gpt-6.2-sol', 'team/second'],
  })
  await page.goto(origin)
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  await picker.click()
  await page.getByRole('button', { name: 'gpt-6.2-sol · 项目网关', exact: true }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await dialog.getByRole('button', { name: '管理 项目网关' }).click()
  await dialog.getByRole('button', { name: '调整模型顺序' }).click()
  await dialog.getByRole('button', { name: '上移 team/second' }).click()
  const field = dialog.getByLabel('模型 ID（可选）')
  await expect(field).toHaveValue('team/second\ngpt-6.2-sol')
  await field.fill('team/second')
  await dialog.getByRole('button', { name: '保存连接' }).click()
  await expect(dialog.getByText('项目网关 连接已保存。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alert')).toContainText('gpt-6.2-sol')
  await page.getByRole('button', { name: '选择模型', exact: true }).click()
  await page.getByRole('button', { name: '其他模型 ID' }).click()
  await chooseSetting(page, page.getByRole('combobox', { name: '模型服务商' }), '项目网关')
  await page.getByLabel('项目网关 模型 ID').fill('team/unlisted')
  await page.getByRole('button', { name: '使用模型' }).click()
  await page.reload()
  await expect(picker).toContainText('team/unlisted · 项目网关')
  await picker.click()
  await page.getByRole('button', { name: 'GPT-6.2 Sol · OpenAI', exact: true }).click()
  await expect(picker).toContainText('GPT-6.2 Sol · OpenAI')
})

test('服务商内拖动和手机调序在保存后生效，取消时保留原顺序', async ({ page, onTestFinished }) => {
  const fixture = await openModelFixture()
  onTestFinished(() => fixture.close())
  await page.goto(fixture.origin)
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  const manage = dialog.getByRole('button', { name: '管理 OpenAI' })
  const sort = dialog.getByRole('button', { name: '调整模型顺序' })
  const rows = dialog.getByRole('list', { name: 'OpenAI 的模型顺序' }).getByRole('listitem')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await manage.click()
  await sort.click()
  await rows.nth(1).dragTo(rows.first(), { targetPosition: { x: 16, y: 3 } })
  await expect(rows.first()).toHaveText('GPT-6.2 Astra')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await manage.click()
  await sort.click()
  await expect(rows.first()).toHaveText('GPT-6.2 Sol')
  await rows.nth(2).dragTo(rows.first(), { targetPosition: { x: 16, y: 3 } })
  await expect(rows.first()).toHaveText('GPT-6.1 Terra')
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.getByRole('button', { name: '上移 GPT-6.2 Astra' }).click()
  await expect(rows.nth(1)).toHaveText('GPT-6.2 Astra')
  await dialog.getByRole('button', { name: '保存连接' }).click()
  await expect(dialog.getByText('OpenAI 连接已保存。')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /选择模型，当前/ }).click()
  const menu = page.getByRole('list', { name: '可选模型' }).getByRole('button')
  await expect(menu.first()).toHaveText('GPT-6.1 Terra')
  await expect(menu.nth(1)).toHaveText('GPT-6.2 Astra')
  await expect(menu.nth(2)).toHaveText('GPT-6.2 Sol')
  expect(fixture.requests).toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('会话模型独立恢复，未发送的选择和新会话默认值互不覆盖', async ({ page, onTestFinished }) => {
  const fixture = await openModelFixture()
  onTestFinished(() => fixture.close())
  const { origin, requests } = fixture
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  async function choose(name: string) {
    await picker.click()
    await menu.getByRole('button', { name, exact: true }).click()
    await expect(picker).toContainText(name)
  }
  async function ask(prompt: string, model: string) {
    await page.getByRole('textbox', { name: '任务内容' }).fill(prompt)
    await page.getByRole('button', { name: '发送任务' }).click()
    await expect(page.locator('.ha-answer').last()).toHaveText('来自 ' + model)
    return page.url()
  }
  await page.goto(origin)
  await choose('GPT-6.2 Sol')
  const first = await ask('第一份方案', 'gpt-6.2-sol')
  await choose('GPT-6.2 Astra')
  await page.getByRole('button', { name: '新建会话', exact: true }).click()
  await expect(picker).toContainText('GPT-6.2 Sol')
  await choose('GPT-5.6 Luna')
  const second = await ask('第二份方案', 'gpt-5.6-luna')
  await openHistory(page)
  await page.getByTitle('第一份方案', { exact: true }).click()
  await page.reload()
  await expect(picker).toContainText('GPT-6.2 Astra')
  await ask('修改第一份方案', 'gpt-6.2-astra')
  await page.goto(second)
  await expect(picker).toContainText('GPT-5.6 Luna')
  await choose('本地测试模式')
  await page.goto(first)
  await expect(picker).toContainText('GPT-6.2 Astra')
  await picker.click()
  await menu.getByRole('button', { name: '设为新会话默认模型' }).click()
  await expect(menu.getByRole('button', { name: '已是新会话默认模型' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.goto(second)
  await expect(picker).toContainText('本地测试模式')
  await page.goto(origin + '/?mode=work')
  await expect(picker).toContainText('GPT-6.2 Astra')
  const work = await ask('独立工作任务', 'gpt-6.2-astra')
  await page.goto(origin)
  await choose('GPT-6.2 Sol')
  await page.goto(work)
  await expect(picker).toContainText('GPT-6.2 Astra')
  const fresh = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
  onTestFinished(() => fresh.close())
  await fresh.goto(first)
  await expect(fresh.getByRole('button', { name: /选择模型，当前/ })).toContainText('GPT-6.2 Astra')
  await fresh.goto(second)
  await expect(fresh.getByRole('button', { name: /选择模型，当前/ })).toContainText('GPT-5.6 Luna')
  const store = fixture.runtime.sessions
  const old = store.create()
  const oldRun = store.begin(old, 'model', '旧会话')
  store.append(oldRun, {
    kind: 'step',
    text: '历史记录',
    notice: { code: 'MODEL_REQUEST', params: { step: 1, model: ' · gpt-6.1-terra' } },
  })
  store.append(oldRun, { kind: 'answer', text: '没有用量记录的回答' })
  await fresh.goto(origin + '/?session=' + old)
  await expect(fresh.getByRole('button', { name: /选择模型，当前/ })).toContainText('GPT-6.1 Terra')
  expect(requests).toEqual(['gpt-6.2-sol', 'gpt-5.6-luna', 'gpt-6.2-astra', 'gpt-6.2-astra'])
})

test.concurrent('从工作台配置 Anthropic，使用原生模型和同名自定义模型运行 Chat 与 Work', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-provider-ui-'))
  const requests: { model: string; effort?: string }[] = []
  const claude = anthropicProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      expect(request.headers.get('authorization')).toBe('Bearer fixture-claude')
      const url = new URL(request.url)
      expect(url.origin).toBe('https://api.anthropic.com')
      if (url.pathname === '/v1/models')
        return Response.json({
          data: [{ id: 'claude-sonnet-5-5', max_input_tokens: 128_000 }],
          has_more: false,
        })
      expect(url.pathname).toBe('/v1/messages')
      const body = await request.json()
      requests.push({ model: body.model, effort: body.output_config?.effort })
      return claudeResult([{ type: 'text', text: 'Claude 已完成 ' + body.model }])
    },
  })
  const settings = await openModelSettings(join(directory, 'models.json'), [
    openAIProvider({
      fetch: () => {
        throw new Error('Unexpected OpenAI request')
      },
    }),
    claude,
  ])
  const runtime = await createRuntime({
    profile: 'scripted',
    directory,
    database: ':memory:',
    plugins: { modelProvider: settings.modelProvider },
  })
  const schedules = openSchedules(':memory:', runtime)
  const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'), settings, undefined, { schedules })
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + (host.address() as AddressInfo).port
  onTestFinished(async () => {
    schedules.close()
    host.close()
    host.closeAllConnections()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await page.goto(url)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await dialog.getByRole('button', { name: '配置 Anthropic' }).click()
  await dialog.getByLabel('API Key').fill('fixture-claude')
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await expect(dialog.getByText('连接成功，可以读取模型列表。')).toBeVisible()
  await dialog.getByRole('button', { name: '保存连接' }).click()
  await expect(dialog.getByText('Anthropic 连接已保存。')).toBeVisible()
  await page.keyboard.press('Escape')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  await picker.click()
  await expect(menu.getByText('GPT-6.2 Astra')).toHaveCount(0)
  await menu.getByRole('button', { name: 'Claude Sonnet 5.5' }).click()
  const context = page.getByRole('button', { name: '上下文分析' })
  const meter = page.getByRole('dialog', { name: '上下文分析' }).getByRole('meter')
  await context.click()
  await expect(meter).toHaveAttribute('max', '208000')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await dialog.getByRole('button', { name: '管理 Anthropic' }).click()
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await expect(dialog.getByText('连接成功，可以读取模型列表。')).toBeVisible()
  await page.keyboard.press('Escape')
  await context.click()
  await expect(meter).toHaveAttribute('max', '128000')
  await page.keyboard.press('Escape')
  await chooseSetting(page, page.getByRole('combobox', { name: /推理强度，当前/ }), '高')
  await page.getByRole('textbox', { name: '任务内容' }).fill('使用 Claude')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByText('Claude 已完成 claude-sonnet-5-5', { exact: true }).first()).toBeVisible()
  expect(requests[0]).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  const schedule = { prompt: 'Later', at: new Date(Date.now() + 3_600_000).toISOString() }
  expect(
    (
      await page.request.post(url + '/api/schedules', {
        data: { ...schedule, model: 'anthropic/claude-sonnet-5-5' },
      })
    ).status(),
  ).toBe(201)
  expect(
    (
      await page.request.post(url + '/api/schedules', {
        data: { ...schedule, model: 'openai/claude-sonnet-5-5' },
      })
    ).status(),
  ).toBe(400)
  expect(
    (
      await page.request.post(url + '/api/model-settings', {
        data: { provider: 'openai', apiKey: 'fixture-openai' },
      })
    ).ok(),
  ).toBe(true)
  await page.goto(url + '/?mode=work')
  await expect(picker).toContainText('Claude Sonnet 5.5')
  await picker.click()
  await menu.getByRole('button', { name: '其他模型 ID' }).click()
  const field = menu.getByRole('combobox', { name: '模型服务商' })
  await chooseSetting(page, field, 'OpenAI')
  await expect(menu.getByLabel('OpenAI 模型 ID')).toBeVisible()
  await chooseSetting(page, field, 'Anthropic')
  await menu.getByLabel('Anthropic 模型 ID').fill('gpt-6.2-astra')
  await menu.getByRole('button', { name: '使用模型' }).click()
  await page.getByRole('textbox', { name: '任务内容' }).fill('通过选定的服务商完成工作')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect.poll(() => requests.at(-1)).toEqual({ model: 'gpt-6.2-astra', effort: undefined })
  await expect.poll(() => runtime.sessions.list().find(({ mode }) => mode === 'work')?.status).toBe('answer')
  await page.reload()
  await expect(picker).toContainText('anthropic/gpt-6.2-astra')
})

test('窄屏英文界面恢复失效的默认模型时能完整显示接入入口', async ({ onTestFinished }) => {
  const fixture = await openModelFixture()
  onTestFinished(() => fixture.close())
  await fixture.settings.remove('openai')
  const phone = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    colorScheme: 'dark',
  })
  onTestFinished(() => phone.close())
  await phone.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.2-sol'))
  await phone.goto(fixture.origin)
  await phone.getByRole('button', { name: 'Choose a model', exact: true }).click()
  const menu = phone.getByRole('dialog', { name: 'Model', exact: true })
  const open = menu.getByRole('button', { name: 'Open model connections' })
  await expect(open).toBeInViewport({ ratio: 1 })
  expect(await menu.locator('.ha-model-menu').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(
    true,
  )
  await open.click()
  await expect(phone.getByRole('tab', { name: 'Model connections' })).toHaveAttribute('aria-selected', 'true')
})

test('远程目录排序后临时失败保留选中项，成功刷新后提示已下架模型', async ({ page, onTestFinished }) => {
  let rows: string[] | undefined = ['org/a', 'org/b']
  const fixture = await openModelFixture(
    openRouterProvider({
      async fetch(url) {
        expect(new URL(new Request(url).url).pathname).toBe('/api/v1/models/user')
        return rows ? Response.json({ data: rows.map((id) => ({ id })) }) : Response.json({}, { status: 503 })
      },
    }),
  )
  onTestFinished(() => fixture.close())
  await page.goto(fixture.origin)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await settings.getByRole('tab', { name: '模型接入' }).click()
  await settings.getByRole('button', { name: '管理 OpenRouter' }).click()
  await settings.getByRole('button', { name: '调整模型顺序' }).click()
  await settings.getByRole('button', { name: '上移 org/b' }).click()
  await settings.getByRole('button', { name: '保存连接' }).click()
  await expect(settings.getByText('OpenRouter 连接已保存。')).toBeVisible()
  await page.keyboard.press('Escape')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  await picker.click()
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  await expect(menu.getByRole('button', { name: / · OpenRouter$/ })).toHaveText([
    'org/b · OpenRouter',
    'org/a · OpenRouter',
  ])
  await menu.getByRole('button', { name: 'org/a · OpenRouter', exact: true }).click()
  await page.getByRole('textbox', { name: '任务内容' }).fill('保留内容')
  rows = undefined
  await picker.click()
  const retry = menu.getByRole('button', { name: '重新读取' })
  await expect(retry).toBeVisible()
  await expect(picker).toContainText('openrouter/org/a')
  rows = ['org/b']
  await retry.click()
  await expect(menu.getByRole('button', { name: 'org/b' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alert')).toContainText('org/a')
  await page.reload()
  await expect(page.getByRole('button', { name: '发送任务' })).toBeDisabled()
  await page.getByRole('button', { name: '选择模型', exact: true }).click()
  await menu.getByRole('button', { name: 'org/b' }).click()
  await expect(page.getByRole('button', { name: '发送任务' })).toBeEnabled()
  await expect(page.getByRole('textbox', { name: '任务内容' })).toHaveValue('保留内容')
})

test.concurrent('OpenRouter loads its remote catalog on demand and keeps native model slugs intact', async ({
  page,
}) => {
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        profile: 'scripted',
        workspace: 'notes',
        tools: [],
        modelProviders: [anthropicProvider(), openRouterProvider()].map((adapter) => ({
          ...adapter,
          hasApiKey: true,
        })),
      } satisfies RuntimeInfo,
    }),
  )
  let reads = 0
  await page.route('**/api/models?provider=openrouter', (route) => {
    reads++
    return reads === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { configured: true, models: ['anthropic/shared:free'] } })
  })
  await page.goto('/')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  await expect(picker).toBeVisible()
  expect(reads).toBe(0)
  await picker.click()
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  await menu.getByRole('button', { name: '重新读取' }).click()
  await menu.getByRole('button', { name: 'anthropic/shared:free · OpenRouter' }).click()
  await expect(picker).toContainText('openrouter/anthropic/shared:free')
  await picker.click()
  await menu.getByRole('button', { name: '搜索模型' }).click()
  const search = menu.getByRole('searchbox')
  await search.fill('anthropic/custom:free')
  await search.press('Enter')
  await expect(menu.getByLabel('OpenRouter 模型 ID')).toHaveValue('anthropic/custom:free')
  await menu.getByRole('button', { name: '使用模型' }).click()
  await page.reload()
  await expect(picker).toContainText('openrouter/anthropic/custom:free')
})

test.concurrent('adds a named compatible connection and runs its selected model from the workbench', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-compatible-ui-'))
  const gateway = await openChatGateway('custom-fixture-key')
  const settings = await openModelSettings(join(directory, 'models.json'))
  const runtime = await createRuntime({
    profile: 'scripted',
    directory,
    database: ':memory:',
    plugins: { modelProvider: settings.modelProvider },
  })
  const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'), settings)
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  onTestFinished(async () => {
    host.close()
    host.closeAllConnections()
    await gateway.close()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await page.goto('http://127.0.0.1:' + (host.address() as AddressInfo).port)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await dialog.getByRole('tab', { name: '模型接入' }).click()
  await dialog.getByRole('button', { name: '添加自定义服务商' }).click()
  const address = dialog.getByLabel('API 地址（Base URL）')
  await dialog.getByLabel('服务商名称（可选）').fill('My Gateway')
  await address.fill(gateway.baseURL + '/other')
  const key = dialog.getByLabel('API Key')
  await key.fill('typed-for-another-address')
  await address.fill(gateway.baseURL)
  await expect(key).toHaveValue('')
  await key.fill('custom-fixture-key')
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await expect(dialog.getByText('连接成功，可以读取模型列表。')).toBeVisible()
  await dialog.getByRole('button', { name: '保存连接' }).click()
  await expect(dialog.getByText('My Gateway 连接已保存。')).toBeVisible()
  await dialog.getByRole('button', { name: '管理 My Gateway' }).click()
  await expect(dialog.getByText(gateway.baseURL, { exact: true })).toBeVisible()
  await expect(key).toHaveValue('')
  await page.keyboard.press('Escape')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  await picker.click()
  await page
    .getByRole('dialog', { name: '模型', exact: true })
    .getByRole('button', { name: gateway.model, exact: true })
    .click()
  await page.getByRole('textbox', { name: '任务内容' }).fill('Run on my gateway')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByText('Gateway answered', { exact: true }).first()).toBeVisible()
  expect(gateway.requests.at(-1)).toEqual({
    path: '/v1/chat/completions',
    authorization: 'Bearer custom-fixture-key',
    model: gateway.model,
  })
  await page.reload()
  await expect(picker).toContainText(gateway.model + ' · My Gateway')
})

test.concurrent('configures manual models on custom Responses and Messages endpoints without a model catalog', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-custom-protocol-ui-'))
  const calls: { path: string; model?: string; key?: string; bearer?: string; stream?: boolean }[] = []
  const upstream = createServer(async (req, res) => {
    const body =
      req.method === 'POST' ? ((await readJson(req)) as { model: string; stream?: boolean }) : undefined
    const path = req.url ?? ''
    calls.push({
      path,
      model: body?.model,
      key: String(req.headers['x-team-key'] ?? ''),
      bearer: req.headers.authorization,
      stream: body?.stream,
    })
    if (path === '/v1/responses') {
      const result = responsesResult({
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Responses gateway answered' }],
          },
        ],
      })
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(await result.text())
    } else if (path === '/v1/invoke?api-version=1' && req.headers['x-team-key'] === 'team-secret') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          id: 'msg_fixture',
          type: 'message',
          role: 'assistant',
          model: body?.model,
          stop_reason: 'end_turn',
          stop_sequence: null,
          content: [{ type: 'text', text: 'Messages gateway answered' }],
          usage: { input_tokens: 2, output_tokens: 3 },
        }),
      )
    } else res.writeHead(404).end()
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const baseURL = 'http://127.0.0.1:' + (upstream.address() as AddressInfo).port + '/v1'
  const settings = await openModelSettings(join(directory, 'models.json'))
  const runtime = await createRuntime({
    profile: 'scripted',
    directory,
    database: ':memory:',
    plugins: { modelProvider: settings.modelProvider },
  })
  const host = webServer(runtime, join(process.cwd(), 'apps/web/dist'), settings)
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  onTestFinished(async () => {
    host.close()
    host.closeAllConnections()
    upstream.close()
    upstream.closeAllConnections()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await page.goto('http://127.0.0.1:' + (host.address() as AddressInfo).port)
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  async function openSettings() {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await dialog.getByRole('tab', { name: '模型接入' }).click()
  }
  await openSettings()
  await dialog.getByRole('button', { name: '添加自定义服务商' }).click()
  await dialog.getByLabel('服务商名称（可选）').fill('Responses gateway')
  await chooseSetting(page, dialog.getByRole('combobox', { name: 'API 协议' }), 'OpenAI Responses')
  await dialog.getByLabel('API 地址（Base URL）').fill(baseURL)
  await dialog.getByLabel('模型 ID（可选）').fill('org/shared')
  await dialog.getByText('高级设置', { exact: true }).click()
  await dialog.getByLabel('支持图片输入的模型 ID（每行一个）').fill('org/shared')
  await chooseSetting(page, dialog.getByRole('combobox', { name: '鉴权方式' }), '无鉴权')
  await expect(dialog.getByLabel('API Key')).toHaveCount(0)
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await expect(dialog.getByText('模型测试成功。')).toBeVisible()
  await dialog.getByRole('button', { name: '保存连接' }).click()
  await expect(dialog.getByText('Responses gateway 连接已保存。')).toBeVisible()
  expect(
    settings.providers().find((provider) => provider.name === 'Responses gateway')?.custom?.imageModelIds,
  ).toEqual(['org/shared'])
  await page.keyboard.press('Escape')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  await picker.click()
  await menu.getByRole('button', { name: 'org/shared', exact: true }).click()
  await page.getByRole('textbox', { name: '任务内容' }).fill('Send to Responses')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByText('Responses gateway answered', { exact: true }).first()).toBeVisible()
  await openSettings()
  await dialog.getByRole('button', { name: '管理 Responses gateway' }).click()
  await dialog.getByLabel('服务商名称（可选）').fill('Messages gateway')
  await chooseSetting(page, dialog.getByRole('combobox', { name: 'API 协议' }), 'Anthropic Messages')
  await dialog.getByText('高级设置', { exact: true }).click()
  await dialog.getByLabel('模型请求路径').fill('/invoke?api-version=1')
  await dialog.getByLabel('密钥请求头名称').fill('X-Team-Key')
  await dialog.getByRole('checkbox', { name: '流式输出' }).uncheck()
  await dialog.getByLabel('API Key').fill('team-secret')
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await expect(dialog.getByText('模型测试成功。')).toBeVisible()
  await dialog.getByRole('button', { name: '另存为新服务商' }).click()
  await expect(dialog.getByRole('button', { name: '管理 Messages gateway' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.reload()
  await picker.click()
  await expect(menu.getByRole('button', { name: 'org/shared · Responses gateway' })).toBeVisible()
  await menu.getByRole('button', { name: 'org/shared · Messages gateway' }).click()
  await page.getByRole('textbox', { name: '任务内容' }).fill('Send to Messages')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect(page.getByText('Messages gateway answered', { exact: true }).first()).toBeVisible()
  expect(calls.map(({ path }) => path)).toEqual([
    '/v1/responses',
    '/v1/responses',
    '/v1/invoke?api-version=1',
    '/v1/invoke?api-version=1',
  ])
  expect(calls.every(({ model, bearer }) => model === 'org/shared' && !bearer)).toBe(true)
  expect(calls[0].stream).toBe(true)
  expect(calls.at(-1)?.stream).toBeFalsy()
})

test.concurrent('从设置列表管理连接，并在手机上挑选近期模型和推理档位', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  let saved: ModelSettings = { provider: 'openai', hasApiKey: false }
  let failNextConnectionRead = true
  const sent: RunRequest[] = []
  let remoteCatalogRequests = 0
  const runtimeInfo = (): RuntimeInfo => ({
    profile: 'scripted',
    modelProviders: [{ ...openAIProvider(), hasApiKey: saved.hasApiKey }],
    workspace: 'notes',
    tools: [],
  })
  await page.route('**/api/config', (route) => route.fulfill({ json: runtimeInfo() }))
  await page.route('**/api/model-settings**', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      if (failNextConnectionRead) {
        failNextConnectionRead = false
        return route.fulfill({ status: 503, json: { error: '暂时无法读取连接。' } })
      }
      return route.fulfill({ json: saved })
    }
    const draft = request.postDataJSON() as ModelSettingsUpdate
    if (request.url().endsWith('/test')) {
      if (draft.apiKey === 'test-invalid')
        return route.fulfill({ status: 400, json: { error: '请检查 API Key。' } })
      return route.fulfill({ json: { ok: true } })
    }
    saved = { ...saved, hasApiKey: Boolean(draft.apiKey || saved.hasApiKey) }
    return route.fulfill({ json: runtimeInfo() })
  })
  await page.route('**/api/models', (route) => {
    remoteCatalogRequests++
    return route.abort()
  })
  await page.route('**/api/sessions/*/runs', (route) => {
    sent.push(route.request().postDataJSON() as RunRequest)
    return route.fulfill({ status: 202, json: { id: 'fixture-run-' + sent.length } })
  })
  await page.goto('/')
  const picker = page.getByRole('button', { name: /选择模型，当前/ })
  const menu = page.getByRole('dialog', { name: '模型', exact: true })
  const effort = page.getByRole('combobox', { name: /推理强度，当前/ })
  const effortOptions = page.getByRole('listbox')
  await expect(effort).toHaveCount(0)
  await picker.click()
  await menu.getByRole('button', { name: '打开模型接入' }).click()
  await expect(menu).toHaveCount(0)
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await expect(settings).toHaveCSS('position', 'fixed')
  await expectDialogFrame(settings)
  await expect(settings).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  const settingsTabs = settings.getByRole('tablist', { name: '设置分区' })
  await expect(settingsTabs).toHaveAttribute('data-orientation', 'horizontal')
  await expect(settingsTabs.getByRole('tab', { name: '模型接入' })).toHaveAttribute('aria-selected', 'true')
  const connections = settings.getByRole('list', { name: '模型服务商' })
  await expect(connections.getByRole('alert')).toHaveText('暂时无法读取连接。')
  await connections.getByRole('button', { name: '重新读取' }).click()
  await expect(connections.getByText('未配置', { exact: true })).toBeVisible()
  await expect(settings.getByRole('button', { name: '保存连接' })).toBeDisabled()
  await expect(settings.getByLabel('模型 ID')).toHaveCount(0)
  await expect(settings.getByLabel('API Key')).toHaveCSS('background-color', 'oklch(1 0 0)')
  await settings.getByLabel('API Key').fill('test-invalid')
  await settings.getByRole('button', { name: '测试连接' }).click()
  await expect(settings.getByRole('alert')).toHaveText('请检查 API Key。')
  await settings.getByLabel('API Key').fill('test-valid')
  await settings.getByRole('button', { name: '测试连接' }).click()
  await expect(settings.getByText('连接成功，可以读取模型列表。')).toBeVisible()
  await settings.getByRole('button', { name: '保存连接' }).click()
  await expect(connections.getByText('已配置', { exact: true })).toBeVisible()
  await expect(connections.getByText('OpenAI 连接已保存。')).toBeVisible()
  await expect(settings.getByLabel('API Key')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await openMobileSettings(page)
  await expect(settingsTabs.getByRole('tab', { name: '通用' })).toHaveAttribute('aria-selected', 'true')
  await settingsTabs.getByRole('tab', { name: '通用' }).press('ArrowRight')
  await settingsTabs.getByRole('tab', { name: '主题' }).press('ArrowRight')
  await connections.getByRole('button', { name: '管理 OpenAI' }).click()
  await expect(settings.getByLabel('API Key')).toHaveValue('')
  await expect(settings.getByPlaceholder('已保存，留空沿用')).toBeVisible()
  await page.keyboard.press('Escape')

  await picker.click()
  await expect(menu.getByRole('searchbox')).toHaveCount(0)
  await expect(menu.getByRole('list', { name: '可选模型' }).getByRole('button')).toHaveText([
    'GPT-6.2 Sol',
    'GPT-6.2 Astra',
    'GPT-6.1 Terra',
    'GPT-6.1 Sol',
    'GPT-6 Astra',
    'GPT-6 Sol',
    'GPT-6 Luna',
    'GPT-5.6 Luna',
  ])
  await expect(menu.getByRole('button', { name: 'GPT-5.6 Luna', exact: true })).toBeInViewport({ ratio: 1 })
  await menu.getByRole('button', { name: 'GPT-6.2 Astra', exact: true }).click()
  await expect(menu).toHaveCount(0)
  await expect(effort).toHaveAccessibleName('推理强度，当前 默认')
  await page.getByRole('textbox', { name: '任务内容' }).fill('第一轮')
  await effort.press('Enter')
  await expect(effortOptions.getByRole('option')).toHaveText(['默认', '低', '中', '高', '极高', '最高'])
  await expect(effortOptions.getByRole('option', { selected: true })).toHaveText('默认')
  await page.keyboard.press('Escape')
  await expect(effortOptions).toHaveCount(0)
  await expect(effort).toBeFocused()
  await effort.press('Enter')
  await expect(effortOptions.getByRole('option', { selected: true })).toBeFocused()
  await page.keyboard.press('End')
  await expect(effortOptions.getByRole('option', { name: '最高', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(effortOptions).toHaveCount(0)
  await expect(effort).toHaveAccessibleName('推理强度，当前 最高')
  expect(sent).toHaveLength(0)
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect
    .poll(() => sent[0])
    .toEqual({ prompt: '第一轮', model: 'gpt-6.2-astra', reasoningEffort: 'max' })
  await expect(page).toHaveURL(/session=/)
  await picker.click()
  await menu.getByRole('button', { name: '搜索模型' }).click()
  const search = menu.getByRole('searchbox', { name: '搜索模型' })
  await search.fill('6.2')
  await expect(menu.getByRole('button', { name: /^GPT-6\.2 Sol/ })).toBeVisible()
  await search.press('Enter')
  await expect(menu).toBeVisible()
  await search.fill('gpt-5.6-luna')
  await search.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(picker).toContainText('GPT-5.6 Luna')
  await expect(effort).toHaveAccessibleName('推理强度，当前 默认')
  await effort.click()
  await effortOptions.getByRole('option', { name: '关闭', exact: true }).click()
  await expect(effort).toHaveAccessibleName('推理强度，当前 关闭')
  expect(sent).toHaveLength(1)
  await page.getByRole('textbox', { name: '任务内容' }).fill('第二轮')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect
    .poll(() => sent[1])
    .toEqual({ prompt: '第二轮', model: 'gpt-5.6-luna', reasoningEffort: 'none' })

  await page.reload()
  await expect(picker).toContainText('GPT-5.6 Luna')
  await expect(effort).toHaveAccessibleName('推理强度，当前 关闭')
  await picker.click()
  await menu.getByRole('button', { name: /^GPT-6\.2 Astra/ }).click()
  await expect(effort).toHaveAccessibleName('推理强度，当前 最高')
  await effort.click()
  await expect(effortOptions.getByRole('option', { selected: true })).toHaveText('最高')
  await effortOptions.getByRole('option', { name: '默认', exact: true }).click()
  await expect(effort).toHaveAccessibleName('推理强度，当前 默认')
  await picker.click()
  await menu.getByRole('button', { name: '其他模型 ID' }).click()
  const custom = menu.getByLabel('OpenAI 模型 ID')
  await expect(custom).toBeFocused()
  await custom.fill('ft:gpt-4.1-mini:fixture-team::example')
  await custom.press('Enter')
  await expect(picker).toContainText('ft:gpt-4.1-mini:fixture-team::example')
  await expect(effort).toHaveCount(0)
  await page.getByRole('textbox', { name: '任务内容' }).fill('第三轮')
  await page.getByRole('button', { name: '发送任务' }).click()
  await expect
    .poll(() => sent[2])
    .toEqual({ prompt: '第三轮', model: 'ft:gpt-4.1-mini:fixture-team::example' })
  await picker.click()
  await menu.getByRole('button', { name: '本地测试模式', exact: true }).click()
  await expect(picker).toContainText('本地测试模式')
  await expect(effort).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(remoteCatalogRequests).toBe(0)
})

baseTest(
  'switches the workbench language and updates API errors without losing the draft',
  async ({ onTestFinished }) => {
    const browserContext = await browser.newContext({
      baseURL: inject('e2eBaseURL'),
      locale: 'en-GB',
      viewport: { width: 1360, height: 850 },
    })
    onTestFinished(() => browserContext.close())
    const page = await browserContext.newPage()
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page).toHaveTitle('Lohu · Agent workbench')
    await expect(page.getByRole('heading', { name: 'Start a chat' })).toBeVisible()
    const composer = page.getByRole('textbox', { name: 'Task prompt' })
    await composer.fill('Read missing file')
    await page.getByRole('button', { name: 'Send task' }).click()
    await expect(page.getByText('Tool error: The requested path was not found.')).toBeVisible()
    await composer.fill('Keep this draft')

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog')
    await settings.getByRole('tab', { name: 'Model connections' }).click()
    await settings.getByRole('button', { name: 'Configure OpenAI' }).click()
    await settings.getByLabel('API Key').fill('invalid key with spaces')
    const modelRequest = page.waitForRequest((request) => request.url().endsWith('/api/model-settings/test'))
    await settings.getByRole('button', { name: 'Test connection' }).click()
    expect((await modelRequest).headers()['accept-language']).toBe('en')
    await expect(settings.getByRole('alert')).toHaveText('Invalid API key format.')

    await settings.getByRole('tab', { name: 'General' }).click()
    await expect(settings.getByLabel('API Key')).toBeHidden()
    await chooseSetting(page, settings.getByRole('combobox', { name: 'Interface language' }), '简体中文')
    await expect(settings.getByRole('heading', { name: '设置', exact: true })).toBeVisible()
    await settings.getByRole('tab', { name: '模型接入' }).click()
    await expect(settings.getByLabel('API Key')).toHaveValue('invalid key with spaces')
    await expect(settings.getByRole('alert')).toHaveText('API Key 格式无效。')
    const chineseRequest = page.waitForRequest((request) =>
      request.url().endsWith('/api/model-settings/test'),
    )
    await settings.getByRole('button', { name: '测试连接' }).click()
    expect((await chineseRequest).headers()['accept-language']).toBe('zh-CN')
    await expect(settings.getByRole('alert')).toHaveText('API Key 格式无效。')
    await settings.getByRole('button', { name: '关闭', exact: true }).click()

    await expect(page.getByRole('textbox', { name: '任务内容' })).toHaveValue('Keep this draft')
    await expect(page.getByRole('article').getByText('Read missing file', { exact: true })).toBeVisible()
    await expect(page.getByText('工具错误：找不到指定路径')).toBeVisible()
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByText('工具错误：找不到指定路径')).toBeVisible()

    await page.setViewportSize({ width: 320, height: 568 })
    await openMobileSettings(page)
    const language = settings.getByRole('combobox', { name: '界面语言' })
    await expect(language).toBeInViewport()
    await chooseSetting(page, language, 'English')
    await expect(settings.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(settings.getByRole('tab', { name: 'Theme' })).toBeInViewport({ ratio: 1 })
    await expect(settings.getByRole('tab', { name: 'Model connections' })).toBeInViewport({ ratio: 1 })
  },
)

test('桌面设置分区支持方向键导航并保存外观', async ({ page }) => {
  await page.goto('/')
  const navigation = page.getByRole('complementary', { name: '会话导航' })
  const trigger = navigation.getByRole('button', { name: '设置', exact: true })
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await expect(trigger).toBeInViewport()
  await trigger.click()

  const tabs = settings.getByRole('tablist', { name: '设置分区' })
  const general = tabs.getByRole('tab', { name: '通用' })
  const theme = tabs.getByRole('tab', { name: '主题' })
  const models = tabs.getByRole('tab', { name: '模型接入' })
  const preferences = settings.getByRole('tabpanel', { name: '通用' })
  await expect(tabs).toHaveAttribute('aria-orientation', 'vertical')
  await expect(general).toHaveAttribute('aria-selected', 'true')
  await expect(settings.getByRole('list', { name: '模型服务商' })).toHaveCount(0)
  const [sidebar, content] = await Promise.all([tabs.boundingBox(), preferences.boundingBox()])
  expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(content!.x)
  expect(sidebar!.y).toBe(content!.y)

  await expect(preferences.getByRole('button', { name: '浅色' })).toHaveCount(0)
  await general.press('ArrowDown')
  await expect(theme).toBeFocused()
  const light = settings.getByRole('button', { name: '浅色', exact: true })
  const dark = settings.getByRole('button', { name: '深色', exact: true })
  await expect(light).toHaveAttribute('aria-pressed', 'true')
  const accent = settings.getByRole('combobox', { name: '主题色' })
  await expect(accent).toHaveCSS('background-color', 'oklch(1 0 0)')
  await theme.press('ArrowDown')
  await expect(models).toBeFocused()
  await expect(models).toHaveAttribute('aria-selected', 'true')
  await expect(settings.getByRole('list', { name: '模型服务商' })).toBeVisible()

  await models.press('ArrowUp')
  await expect(theme).toBeFocused()
  await accent.press('Enter')
  const options = page.getByRole('listbox')
  await expect(options).toBeVisible()
  await expect(options.getByRole('option', { selected: true })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(options).toHaveCount(0)
  await expect(settings).toBeVisible()
  await expect(accent).toBeFocused()
  await light.press('ArrowRight')
  await expect(dark).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dark).toHaveAttribute('aria-pressed', 'true')
  await expect(settings).toHaveCSS('background-color', 'rgb(32, 38, 50)')
  await settings.getByRole('button', { name: '宽松' }).click()
  await expect(settings.locator('.ha-reading-sample')).toHaveCSS('font-size', '16px')
  await accent.press('Enter')
  await expect(options.getByRole('option', { selected: true })).toBeFocused()
  await expect(options.locator('..')).toHaveCSS('background-color', 'rgb(32, 38, 50)')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.reload()
  await trigger.click()
  await theme.click()
  await expect(dark).toHaveAttribute('aria-pressed', 'true')
  await expect(settings.getByRole('button', { name: '宽松' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.ha-composer textarea')).toHaveCSS('font-size', '16px')
})

test('主题色立即生效、随外观适配并保留到刷新后', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const composer = page.getByRole('textbox', { name: '任务内容' })
  const send = page.locator('button[aria-label="发送任务"]')
  await composer.fill('预览主题色')
  await expect(send).toHaveCSS('background-color', 'rgb(135, 78, 254)')

  const trigger = page.getByRole('button', { name: '设置', exact: true })
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  const theme = settings.getByRole('tab', { name: '主题' })
  const accent = settings.getByRole('combobox', { name: '主题色' })
  const value = accent.locator('[data-slot="select-value"]')

  await trigger.click()
  await theme.click()
  await expect(value).toHaveText('默认')
  await accent.press('Enter')
  const options = page.getByRole('listbox')
  await expect(options.getByRole('option', { name: '默认', selected: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(options.getByRole('option', { name: '蓝色' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(value).toHaveText('蓝色')
  await expect(send).toHaveCSS('background-color', 'rgb(29, 78, 216)')

  await settings.getByRole('button', { name: '深色', exact: true }).click()
  await expect(value).toHaveText('蓝色')
  await expect(send).toHaveCSS('background-color', 'rgb(147, 197, 253)')

  await page.reload()
  await page.getByRole('textbox', { name: '任务内容' }).fill('预览主题色')
  await page.setViewportSize({ width: 320, height: 568 })
  await openMobileSettings(page)
  await theme.click()
  await expect(accent).toBeInViewport({ ratio: 1 })
  await expect(value).toHaveText('蓝色')
  await expect(send).toHaveCSS('background-color', 'rgb(147, 197, 253)')
  await chooseSetting(page, accent, '默认')
  await expect(value).toHaveText('默认')
  await expect(send).toHaveCSS('background-color', 'rgb(135, 78, 254)')
})

test('自定义主题色支持精确输入和取色，切换预设后仍可恢复', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await page.getByRole('textbox', { name: '任务内容' }).fill('预览自定义主题色')
  const send = page.locator('button[aria-label="发送任务"]')
  const trigger = page.getByRole('button', { name: '设置', exact: true })
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  const theme = settings.getByRole('tab', { name: '主题' })
  const accent = settings.getByRole('combobox', { name: '主题色' })
  const picker = settings.getByRole('group', { name: '取色器' })
  const hex = settings.getByRole('textbox', { name: 'HEX 色值' })

  await trigger.click()
  await theme.click()
  await chooseSetting(page, accent, '自定义')
  const hue = picker.getByRole('slider', { name: '色相', exact: true })
  const area = picker.locator('.ha-color-picker-area')
  await expect(hue).toBeVisible()
  await hex.fill('#306080')
  await expect(send).toHaveCSS('background-color', 'rgb(44, 88, 118)')
  await hex.fill('#XYZ')
  await hex.press('Enter')
  await expect(hex).toHaveAttribute('aria-invalid', 'true')
  await expect(picker.getByRole('alert')).toBeVisible()
  await expect(send).toHaveCSS('background-color', 'rgb(44, 88, 118)')
  await hex.press('Escape')
  await expect(hex).toHaveValue('#306080')
  await expect(picker.getByRole('alert')).toHaveCount(0)

  await hue.press('ArrowRight')
  await expect(hex).not.toHaveValue('#306080')
  const afterHue = await hex.inputValue()
  await area.getByRole('slider').first().press('ArrowUp')
  await expect(hex).not.toHaveValue(afterHue)
  const afterBrightness = await hex.inputValue()
  await area.click({ position: { x: 80, y: 40 } })
  await expect(hex).not.toHaveValue(afterBrightness)

  await hex.fill('369')
  await hex.press('Enter')
  await expect(hex).toHaveValue('#336699')
  await settings.getByRole('button', { name: '深色', exact: true }).click()
  await expect(hex).toHaveValue('#336699')
  await expect(send).toHaveCSS('background-color', 'rgb(132, 163, 193)')
  await chooseSetting(page, accent, '默认')
  await expect(picker).toHaveCount(0)

  await page.reload()
  await page.setViewportSize({ width: 320, height: 568 })
  await openMobileSettings(page)
  await theme.click()
  await chooseSetting(page, accent, '自定义')
  await expect(hex).toHaveValue('#336699')
  await expect(hex).toBeInViewport({ ratio: 1 })
})

test('附件、会话引用和定时任务管理可从工作台直接操作', async ({ page, onTestFinished }) => {
  const { startLohuServer } = await import('../../apps/server/src/start.ts')
  const root = await mkdtemp(join(tmpdir(), 'lohu-web-capabilities-'))
  const app = await startLohuServer({
    port: 0,
    data: root,
    assets: join(process.cwd(), 'apps/web/dist'),
    managedWorkspaceRoot: join(root, 'workspaces'),
    skillsDirectory: join(root, 'skills'),
  })
  onTestFinished(async () => {
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  const url = 'http://127.0.0.1:' + app.port
  await page.request.post(url + '/api/model-settings', { data: { apiKey: 'local-fixture' } })
  const source = (await (await page.request.post(url + '/api/sessions', { data: {} })).json()) as {
    id: string
  }
  await page.request.post(url + '/api/sessions/' + source.id + '/runs', {
    data: { prompt: '列出目录', model: null },
  })
  await page.addInitScript(() => {
    localStorage.setItem('hala.model', 'gpt-6.2-sol')
  })
  await page.goto(url)
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('project material') })
  const composer = page.getByRole('textbox', { name: '任务内容' })
  const cards = page.locator('.ha-composer').getByRole('list', { name: '附件' })
  await expect(cards.getByText('project material')).toBeVisible()
  await expect(composer).toHaveValue('')
  const imageName = 'ig_' + '0640345efac0e4c8'.repeat(4) + '.png'
  const viewImage = '查看图片 ' + imageName
  await composer.evaluate((element, name) => {
    const clipboardData = new DataTransfer()
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAADAAAABgCAAAAAB+566sAAAAKElEQVR4nO3LoQEAAAwCIP+/wlONy+vQSZ8iCIIgCIIgCIIgCIIgCGchHkCm8yxppwAAAABJRU5ErkJggg==',
      ),
      (ch) => ch.charCodeAt(0),
    )
    clipboardData.items.add(new File([png], name, { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
  }, imageName)
  const thumbnail = cards.getByRole('button', { name: viewImage })
  const picture = thumbnail.locator('img')
  await picture.evaluate((img: HTMLImageElement) => img.decode())
  expect(await picture.boundingBox()).toEqual(await thumbnail.boundingBox())
  await expect(picture).toHaveCSS('object-fit', 'contain')

  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await thumbnail.click()
  const imageDialog = page.getByRole('dialog', { name: imageName })
  const fullImage = imageDialog.getByRole('img', { name: imageName })
  await expect(fullImage).toBeVisible()
  expect(await fullImage.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(96)
  await expectDialogFrame(imageDialog)
  await page.keyboard.press('Escape')
  await page.setViewportSize(desktop)
  await composer.evaluate((element) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['dropped notes'], 'dropped.txt', { type: 'text/plain' }))
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }))
  })
  await expect(cards.getByText('dropped notes')).toBeVisible()
  await cards.getByRole('button', { name: '移除 dropped.txt' }).click()
  await expect(cards.getByText('dropped.txt')).toHaveCount(0)
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') })
  await expect(
    cards.locator('[data-kind="file"]').filter({ hasText: 'report.pdf' }).locator('svg').first(),
  ).toBeVisible()
  await page.getByRole('button', { name: '引用文件或会话' }).click()
  await page
    .getByRole('grid', { name: '引用候选' })
    .getByRole('button', { name: '列出目录', exact: true })
    .click()
  await expect(
    cards.locator('[data-kind="session"]').getByText('列出目录', { exact: true }).first(),
  ).toBeVisible()
  await page.getByRole('button', { name: '定时任务', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '定时任务' })
  await expectDialogFrame(dialog)
  const frequency = dialog.getByRole('combobox', { name: '重复' })
  const weekday = dialog.getByRole('combobox', { name: '星期' })
  await expect(frequency).toContainText('每周')
  await expect(weekday).toContainText('星期五')
  await chooseSetting(page, weekday, '星期日')
  await dialog.getByLabel('执行要求').fill('生成本周摘要')
  const create = page.waitForRequest(
    (request) => request.url().endsWith('/schedules') && request.method() === 'POST',
  )
  await dialog.getByRole('button', { name: '创建定时任务' }).click()
  expect((await create).postDataJSON()).toMatchObject({ cron: '0 17 * * 0' })
  await expect(dialog.getByText('生成本周摘要', { exact: true })).toBeVisible()
  await expect(weekday).toContainText('星期五')
  await dialog.getByRole('button', { name: '暂停', exact: true }).click()
  await expect(dialog.getByText('已暂停', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(dialog.getByText(/下次执行/)).toBeVisible()
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  await expect(dialog.getByText('生成本周摘要', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '定时任务', exact: true })).toBeFocused()
  await page.setViewportSize({ width: 320, height: 568 })
  await openHistory(page)
  const drawer = page.getByRole('dialog', { name: '会话导航' })
  await expect(drawer).toHaveCSS('border-radius', '0px')
  await drawer.getByRole('button', { name: '定时任务', exact: true }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCSS(
    'background-color',
    'rgba(17, 15, 42, 0.19)',
  )
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toHaveCSS('width', '44px')
  await weekday.press('Enter')
  const days = page.getByRole('listbox')
  await expect(days.getByRole('option', { selected: true })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(days.getByRole('option', { name: '星期日' })).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[data-slot="select-scroll-down-button"]')).toBeVisible()
  await page.keyboard.press('End')
  await expect(days.getByRole('option', { name: '星期六' })).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[data-slot="select-scroll-up-button"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(weekday).toBeFocused()
  await dialog.getByLabel('执行要求').fill('第一行\n'.repeat(60))
  await expect(frequency).toHaveCSS('min-height', '44px')
  await chooseSetting(page, frequency, '每天')
  await expect(weekday).toHaveCount(0)
  await expect(dialog.locator('input[type="time"]')).toBeVisible()
  await chooseSetting(page, frequency, '一次')
  await expect(dialog.locator('input[type="datetime-local"]')).toBeInViewport({ ratio: 1 })
  await expectDialogFrame(dialog)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '打开会话导航' })).toBeFocused()
  await page.setViewportSize(desktop)
  await page.getByRole('button', { name: /选择模型，当前/ }).click()
  await page.getByRole('button', { name: '本地测试模式', exact: true }).click()
  const runRequest = page.waitForRequest(
    (request) => request.url().endsWith('/runs') && request.method() === 'POST',
  )
  await page.getByRole('button', { name: '发送任务', exact: true }).click()
  const payload = (await runRequest).postDataJSON() as RunRequest
  expect(payload.prompt).toContain('[brief.txt] (attachment ')
  expect(payload.prompt).not.toContain('dropped.txt')
  const sent = page.locator('.ha-question').getByRole('list', { name: '附件' })
  await expect(sent.getByText('project material')).toBeVisible()
  await page.reload()
  await expect(sent.getByRole('button', { name: viewImage })).toBeVisible()
  await expect(page.locator('.ha-bar-title')).not.toContainText('(attachment ')
  await page.getByRole('button', { name: '重新编辑提问' }).click()
  await expect(cards.getByText('project material')).toBeVisible()
  await expect(composer).toHaveValue('')
  await composer.fill('请阅读附件')
  await cards.getByRole('button', { name: '移除 brief.txt' }).click()
  await expect(composer).toHaveValue('请阅读附件')
  await expect(cards.getByText('project material')).toHaveCount(0)
})

test('Work 审批期间可以追加要求并撤回待执行的文件写入', async ({ page, onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-follow-up-ui-'))
  const runtime = await createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: root,
    toolApprovals: true,
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: () => ({
              name: 'fixture',
              service: {
                async decide(messages) {
                  return messages.some(
                    (message) => message.role === 'user' && message.text.includes('只需口头总结'),
                  )
                    ? { kind: 'answer', text: '已按追加要求完成口头总结。' }
                    : {
                        kind: 'tools',
                        text: '',
                        calls: [
                          {
                            id: 'write',
                            name: 'create_document',
                            args: JSON.stringify({ path: 'report.md', content: 'original' }),
                          },
                        ],
                      }
                },
              },
            }),
          } satisfies ModelProvider)
        },
      },
    },
  })
  const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.close()
    server.closeAllConnections()
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const taskId = crypto.randomUUID()
  const job = runtime.createWork({ taskId, prompt: '写一份报告', model: 'fixture' })
  await page.goto(
    'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/?mode=work&session=' + taskId,
  )
  await expect(page.getByRole('button', { name: '允许一次' })).toBeVisible()
  await page.getByRole('textbox', { name: '任务内容' }).fill('只需口头总结')
  await page.getByRole('button', { name: '追加要求' }).click()
  await job.done
  await expect(page.getByText('已按追加要求完成口头总结。', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('只需口头总结', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '允许一次' })).toHaveCount(0)
  await expect(readFile(join(root, 'report.md'))).rejects.toThrow()
})

test('会话预览保留 PDF 页码并交付修订原件，文件树可看源码、Markdown、HTML 和图片', async ({
  page,
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-preview-e2e-'))
  const path = '报告.pdf'
  const generator = await page.context().newPage()
  async function makeReport(revised: boolean) {
    await generator.setContent(
      '<h1>First page</h1><section style="break-before:page"><h1 style="color:' +
        (revised ? 'blue' : 'red') +
        '">' +
        (revised ? 'Revised second page' : 'Original second page') +
        '</h1></section>',
    )
    return generator.pdf({ format: 'A4', printBackground: true })
  }
  const initial = await makeReport(false)
  const revision = await makeReport(true)
  await generator.screenshot({ path: join(root, 'sample.png'), clip: { x: 0, y: 0, width: 50, height: 30 } })
  await generator.close()
  await Promise.all([
    writeFile(join(root, 'notes.md'), '# 验收记录\n\n正文。'),
    writeFile(join(root, 'source.ts'), '// 中文注释\n'.repeat(4000) + 'export const end = true'),
    writeFile(
      join(root, 'result.html'),
      '<h1>静态报告</h1><script>document.body.textContent="内容已替换"</script>',
    ),
    writeFile(
      join(root, 'mark.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><circle cx="8" cy="8" r="6"/></svg>',
    ),
  ])
  const settings = await openModelSettings(join(root, '.models.json'))
  await settings.save({ apiKey: 'fixture-key' })
  const model: ModelProvider = {
    current: () => ({
      name: 'fixture-pdf',
      service: {
        async decide(messages) {
          const last = messages.at(-1)!
          const revised = messages.findLast((m) => m.role === 'user')?.text.includes('修改第二页')
          if (last.role === 'user')
            return {
              kind: 'tools',
              text: '',
              calls: [{ id: 'generate', name: 'generate_report', args: JSON.stringify({ revised }) }],
            }
          if (last.role === 'tool' && last.id === 'generate')
            return {
              kind: 'tools',
              text: '',
              calls: [{ id: 'present', name: 'present_file', args: JSON.stringify({ path }) }],
            }
          return { kind: 'answer', text: revised ? '第二页已修改。' : '报告已生成。' }
        },
      },
    }),
  }
  const files: ToolProvider = {
    forScope: () => [
      {
        catalog: [
          {
            name: 'generate_report',
            description: 'Generate the test report',
            parameters: { type: 'object', properties: { revised: { type: 'boolean' } } },
          },
        ],
        async execute(call) {
          await writeFile(join(root, path), JSON.parse(call.args).revised ? revision : initial)
          return path
        },
      },
    ],
  }
  const runtime = await createRuntime({
    profile: 'model',
    directory: root,
    database: ':memory:',
    plugins: {
      modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', model) },
      toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', files) },
    },
  })
  const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'), settings)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const id = crypto.randomUUID()
  await runtime.createWork({ taskId: id, prompt: '生成两页 PDF' }).done
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/?mode=work&session=' + id
  await page.goto(url)
  await page.getByRole('link', { name: '预览文件 · ' + path }).click()
  const preview = page.getByRole('region', { name: '预览文件', exact: true })
  await expect(preview.getByText('第 1 / 2 页')).toBeVisible()
  await preview.getByRole('button', { name: '下一页' }).click()
  const canvas = preview.locator('canvas[aria-busy="false"]')
  await expect(canvas).toHaveAttribute('aria-label', '报告.pdf 第 2 页')
  const download = preview.getByRole('link', { name: '下载 ' + path })
  const initialUrl = await download.getAttribute('href')
  const firstImage = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL())
  const compose = page.getByRole('textbox', { name: '任务内容' })
  await compose.fill('修改第二页')
  await compose.press('Enter')
  await expect(page.getByText('第二页已修改。', { exact: true })).toBeVisible()
  await expect(download).not.toHaveAttribute('href', initialUrl!)
  await expect(canvas).toHaveAttribute('aria-label', '报告.pdf 第 2 页')
  expect(await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL())).not.toBe(firstImage)
  const downloaded = page.waitForEvent('download')
  await download.click()
  const attachment = await downloaded
  expect(attachment.suggestedFilename()).toBe(path)
  expect(await readFile((await attachment.path())!)).toEqual(revision)
  expect(await readFile(join(root, path))).toEqual(revision)

  const tree = page.getByRole('region', { name: '文件', exact: true })
  async function view(name: string) {
    await preview.getByRole('button', { name: '返回文件' }).click()
    await tree.getByRole('link', { name, exact: true }).click()
  }
  await view('notes.md')
  await expect(preview.getByRole('heading', { name: '验收记录' })).toBeVisible()
  await preview.getByRole('button', { name: '显示源码' }).click()
  await expect(preview.locator('pre')).toContainText('# 验收记录')
  await view('result.html')
  await expect(preview.frameLocator('iframe').getByRole('heading', { name: '静态报告' })).toBeVisible()
  await view('source.ts')
  await expect(preview.locator('pre')).not.toContainText('export const end')
  await preview.getByRole('button', { name: '下一页' }).click()
  await expect(preview.locator('pre')).toContainText('export const end')
  await preview.getByRole('button', { name: '上一页' }).click()
  await expect(preview.getByText('第 1 页', { exact: true })).toBeVisible()
  await view('sample.png')
  await expect
    .poll(() => preview.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(50)
  await page.setViewportSize({ width: 390, height: 844 })
  await view('mark.svg')
  await expect
    .poll(() => preview.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(24)
  await expect(preview).toBeInViewport()
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight <= window.innerHeight + 1 &&
        document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
})

test.concurrent('手机全局搜索支持跨工作区检索、工作区筛选、原文分页与会话定位', async ({
  page,
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-history-web-'))
  await mkdir(join(root, 'other'))
  const runtime = await createRuntime({ directory: root, database: ':memory:', profile: 'scripted' })
  const server = webServer(runtime, join(process.cwd(), 'apps/web/dist'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await Promise.all([closed, runtime.close()])
    await rm(root, { recursive: true, force: true })
  })
  const turn = (session: string, prompt: string, answer: string) => {
    const run = runtime.sessions.begin(session, 'model', prompt)
    runtime.sessions.append(run, { kind: 'answer', text: answer })
    return run
  }
  const first = runtime.createSession()
  turn(first, '项目周会', '初次讨论')
  const target = turn(
    first,
    '审批后的版本',
    '背景'.repeat(1300) + '配色决议 ZX-71' + '细节'.repeat(1200) + '尾部签字',
  )
  for (let i = 0; i < 10; i++) turn(first, '后续议题 ' + i, '独立议题')
  const second = runtime.createSession()
  turn(second, '本次核对', '等待检索')
  const other = runtime.createSession((await runtime.workspaces!.add(join(root, 'other'))).id)
  const privateTurn = turn(other, '其他项目', '配色决议 PRIVATE')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/?session=' + second)
  await openHistory(page)
  await page.getByRole('button', { name: '全局搜索' }).click()
  const panel = page.getByRole('dialog', { name: '全局搜索' })
  await expect(page.getByRole('dialog', { name: '会话导航' })).toBeHidden()
  await panel.getByRole('searchbox').fill('配色决议')
  await expect(panel.getByText(/PRIVATE/)).toBeVisible()
  await chooseSetting(page, panel.getByRole('combobox', { name: '筛选工作区' }), '默认工作区')
  const result = panel.getByRole('button', { name: /项目周会.*ZX-71/ })
  await expect(result).toBeVisible()
  await expect(panel.getByText(/PRIVATE/)).toHaveCount(0)
  await result.click()
  const original = panel.locator('pre')
  await expect(original).toContainText('配色决议 ZX-71')
  await panel.getByRole('button', { name: '下一页' }).click()
  await expect(original).toContainText('尾部签字')
  await expect(panel.getByRole('button', { name: '上一页' })).toBeInViewport()
  expect(
    await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    })),
  ).toMatchObject({ width: 390, height: 844, viewportWidth: 390, viewportHeight: 844 })
  const opened = page.waitForEvent('popup')
  await panel.getByRole('link', { name: '打开原会话' }).click()
  const peer = await opened
  await expect(peer).toHaveURL(origin + '/?mode=chat&session=' + first + '#run-' + target)
  const anchoredPrompt = peer.locator('#run-' + target + ' .ha-question')
  await expect(anchoredPrompt).toHaveText('审批后的版本')
  await expect(anchoredPrompt).toBeInViewport()
  const forbidden = await page.request.post(origin + '/api/sessions/' + second + '/history', {
    data: { session_id: other, run_id: privateTurn, event: 1 },
  })
  expect(forbidden.status()).toBe(400)
  expect(await forbidden.json()).toMatchObject({ code: 'TOOL_HISTORY_NOT_FOUND' })
})

test.concurrent('刷新后分别恢复会话与新建页草稿，保留附件和发送期间新输入的文字', async ({ page }) => {
  const create = async () =>
    (await (await page.request.post('/api/sessions', { data: {} })).json()).id as string
  const first = await create(),
    second = await create()
  const input = page.getByRole('textbox', { name: '任务内容' })
  await page.goto('/?session=' + first)
  await input.fill('第一份草稿')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await expect(page.getByText('draft.txt', { exact: true })).toBeVisible()
  await page.goto('/?session=' + second)
  await expect(input).toBeEmpty()
  await input.fill('第二份草稿')
  await page.reload()
  await expect(input).toHaveValue('第二份草稿')
  await page.goto('/?session=' + first)
  await expect(input).toHaveValue('第一份草稿')
  await expect(page.getByText('draft.txt', { exact: true })).toBeVisible()
  await expect(page.locator('.ha-attachment-excerpt')).toHaveText('hello')
  const gate = new EventEmitter()
  const release = once(gate, 'release')
  const submitted = once(gate, 'submitted')
  await page.route('**/api/sessions/' + first + '/runs', async (route) => {
    gate.emit('submitted')
    await release
    await route.continue()
  })
  await input.press('Enter')
  await submitted
  await input.fill('发送期间写下的新想法')
  gate.emit('release')
  await expect(page.locator('.ha-question')).toContainText('第一份草稿')
  await page.reload()
  await expect(input).toHaveValue('发送期间写下的新想法')
  await page.goto('/')
  await input.fill('新 Chat 草稿')
  await page.goto('/?mode=work')
  await expect(input).toBeEmpty()
  await input.fill('新 Work 草稿')
  await page.reload()
  await expect(input).toHaveValue('新 Work 草稿')
  await page.goto('/')
  await expect(input).toHaveValue('新 Chat 草稿')
})

test.concurrent('Work 队列刷新后可编辑、撤回或转为追加，关页后仍按序发送一次', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-browser-queue-'))
  const gate = new EventEmitter()
  const release = once(gate, 'release')
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: () => ({
              name: 'fixture',
              service: {
                async decide() {
                  await release
                  return { kind: 'answer', text: '已处理' }
                },
              },
            }),
          })
        },
      },
    },
  })
  const id = crypto.randomUUID()
  const job = runtime.createWork({ taskId: id, prompt: '工作正在进行' })
  const server = webServer(runtime, 'apps/web/dist')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    gate.emit('release')
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/?mode=work&session=' + id
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url)
  const input = page.getByRole('textbox', { name: '任务内容' })
  const queue = page.getByRole('region', { name: '下一轮队列' })
  const enqueue = async (text: string) => {
    await input.fill(text)
    await page.getByRole('button', { name: '排到下一轮' }).click()
    await expect(queue.getByText(text, { exact: true })).toBeVisible()
  }
  // The server commits the submission, but the first acknowledgment never reaches the browser.
  await page.route(
    '**/api/sessions/' + id + '/queue/*',
    async (route) => {
      await route.fetch()
      await route.abort('failed')
    },
    { times: 1 },
  )
  await enqueue('排队草案')
  await page.reload()
  await expect(input).toHaveValue('')
  await expect(queue.getByRole('listitem')).toHaveCount(1)
  await queue.getByRole('button', { name: '编辑排队消息' }).click()
  await queue.getByRole('textbox', { name: '编辑排队消息' }).fill('排队定稿')
  await queue.getByRole('button', { name: '保存修改' }).click()
  await expect(queue.getByText('排队定稿', { exact: true })).toBeVisible()
  await enqueue('撤回这一项')
  await enqueue('应在本轮补充')
  const second = await page.context().newPage()
  await second.goto(url)
  const remote = second.getByRole('region', { name: '下一轮队列' })
  await remote
    .getByRole('listitem')
    .filter({ hasText: '撤回这一项' })
    .getByRole('button', { name: '移除排队消息' })
    .click()
  await expect(queue.getByRole('listitem')).toHaveCount(2)
  await queue
    .getByRole('listitem')
    .filter({ hasText: '应在本轮补充' })
    .getByRole('button', { name: '转为本轮追加' })
    .click()
  await expect(remote.getByRole('listitem')).toHaveCount(1)
  await expect(queue.getByText('排队定稿', { exact: true })).toBeInViewport()
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]),
  ).toEqual([390, 844])
  await enqueue('最后一项')
  await second.close()
  await page.close()
  gate.emit('release')
  await job.done
  const read = () => runtime.sessions.get(id)!
  await expect
    .poll(() => read().runs.map((r) => [r.prompt, r.status]))
    .toEqual([
      ['工作正在进行', 'answer'],
      ['排队定稿', 'answer'],
      ['最后一项', 'answer'],
    ])
  expect(
    read()
      .runs[0].events.filter((e) => e.kind === 'follow-up')
      .map((e) => e.text),
  ).toEqual(['应在本轮补充'])
  expect(read().queue).toEqual([])
})

test('从 @ 目录下钻引用带空格的文件，Chat 读取后将剪贴板里的路径交给 Work 排队修改', async ({
  page,
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-ref-browser-'))
  const directory = join(root, 'project')
  const path = '素材 目录/最终 方案.md'
  await mkdir(join(directory, '素材 目录'), { recursive: true })
  await writeFile(join(directory, path), '文档版本 v1')
  for (let i = 0; i < 8; i++) await writeFile(join(directory, `参考资料-${i}.txt`), '')
  const gate = new EventEmitter()
  const release = once(gate, 'release')
  const settings = await openModelSettings(join(root, 'models.json'))
  await settings.save({ apiKey: 'fixture' })
  const provider: ModelProvider = {
    current: () => ({
      name: 'gpt-6.2-sol',
      service: {
        async decide(messages) {
          const last = messages.at(-1)!
          if (last.role === 'tool') return { kind: 'answer', text: last.text }
          const typed = messages.findLast((m) => m.role === 'user')!.text
          const ref = /@"([^"]+)"/u.exec(typed)?.[1]
          if (!ref) {
            await release
            return { kind: 'answer', text: '首轮完成' }
          }
          const edit = typed.includes('更新')
          return {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: crypto.randomUUID(),
                name: edit ? 'edit_file' : 'read_file',
                args: JSON.stringify(edit ? { path: ref, old_text: 'v1', new_text: 'v2' } : { path: ref }),
              },
            ],
          }
        },
      },
    }),
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    plugins: {
      modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', provider) },
    },
  })
  const server = webServer(runtime, 'apps/web/dist', settings)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    gate.emit('release')
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  await page.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.2-sol'))
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin)
  const input = page.getByRole('textbox', { name: '任务内容' })
  const options = page.getByRole('grid', { name: '引用候选' })
  const suggestions = page.locator('.ha-reference-menu')
  const editor = page.locator('.ha-composer')
  await page.setViewportSize({ width: 320, height: 568 })
  for (const expanded of [false, true]) {
    if (expanded) await page.getByRole('button', { name: '展开编辑' }).click()
    await input.fill('@')
    await expect(options.getByRole('button', { name: '参考资料-7.txt' })).toBeVisible()
    await expect(suggestions).toHaveAttribute('data-side', expanded ? 'top' : 'bottom')
    await expect(suggestions).toBeInViewport({ ratio: 1 })
    await expect(options.getByRole('row').first()).toBeInViewport({ ratio: 1 })
    expect(await suggestions.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const before = await editor.boundingBox()
    await input.press('ArrowUp')
    await expect(options.getByRole('row').last()).toHaveAttribute('aria-selected', 'true')
    await expect(options.getByRole('row').last()).toBeInViewport({ ratio: 1 })
    expect(await editor.boundingBox()).toEqual(before)
    await input.press('Escape')
    await expect(suggestions).toBeHidden()
    await input.fill('')
  }
  await input.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await input.fill('user@example.org')
  await expect(options).toHaveCount(0)
  await input.fill('@素材')
  await expect(options.getByRole('button', { name: '素材 目录/' })).toBeVisible()
  await input.press('Enter')
  await expect(input).toHaveValue('@"素材 目录/" ')
  await input.fill('@"素材')
  await expect(options.getByRole('button', { name: '素材 目录/' })).toBeVisible()
  await input.press('Tab')
  await expect(input).toHaveValue('@"素材 目录/')
  await expect(options.getByRole('button', { name: path })).toBeInViewport()
  await input.press('Enter')
  const reference = '@"' + path + '"'
  await expect(input).toHaveValue(reference + ' ')
  await input.press('ControlOrMeta+a')
  await input.press('ControlOrMeta+c')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(reference + ' ')
  await input.fill('读取 ' + reference)
  await input.press('Enter')
  await expect(page.locator('.ha-answer').last()).toHaveText('文档版本 v1')
  const taskId = crypto.randomUUID()
  const first = runtime.createWork({ taskId, prompt: '等待下一项任务' })
  await page.goto(origin + '/?mode=work&session=' + taskId)
  await input.fill('更新 ')
  await input.press('End')
  await input.press('ControlOrMeta+v')
  await expect(input).toHaveValue('更新 ' + reference + ' ')
  await page.getByRole('button', { name: '排到下一轮' }).click()
  await expect(page.getByRole('region', { name: '下一轮队列' })).toContainText(reference)
  gate.emit('release')
  await first.done
  await expect.poll(() => readFile(join(directory, path), 'utf8')).toBe('文档版本 v2')
  await expect.poll(() => runtime.sessions.get(taskId)?.runs.at(-1)?.status).toBe('answer')
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]),
  ).toEqual([390, 844])
})

test('手机选择回答的一段原文，分别加入当前草稿和另一个 Work，再按原文发送', async ({
  page,
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-quote-browser-'))
  const gate = new EventEmitter()
  const release = once(gate, 'release')
  const received: string[] = []
  const provider: ModelProvider = {
    current: () => ({
      name: 'quote-fixture',
      service: {
        async decide(messages) {
          received.push(messages.findLast((entry) => entry.role === 'user')!.text)
          if (received.length === 1) await release
          return { kind: 'answer', text: '已处理' }
        },
      },
    }),
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    plugins: {
      modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', provider) },
    },
  })
  const source = runtime.createSession()
  const turn = runtime.sessions.begin(source, 'model', '来源讨论')
  runtime.sessions.append(turn, {
    kind: 'answer',
    text: '未选的开头。**核对价格**和数量。\n\n保留第二段。\n\n未选的结尾。',
  })
  const target = crypto.randomUUID()
  const job = runtime.createWork({ taskId: target, prompt: '接收摘录的任务' })
  const server = webServer(runtime, 'apps/web/dist')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    gate.emit('release')
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const input = page.getByRole('textbox', { name: '任务内容' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/?mode=work&session=' + target)
  await input.fill('目标草稿已有文字')
  await page.goto(origin + '/?session=' + source)
  await input.fill('来源草稿补充要求')
  await input.press('End')
  for (const _ of '补充要求') await input.press('ArrowLeft')
  const answer = page.locator('.ha-answer').first()
  await expect(answer.locator('[data-streamdown="strong"]')).toHaveText('核对价格')
  const selectPassage = () =>
    answer.evaluate((el) => {
      const range = document.createRange()
      range.setStart(el.querySelector('[data-streamdown="strong"]')!.firstChild!, 0)
      const last = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let endpoint = last.nextNode()
      while (endpoint && endpoint.textContent !== '保留第二段。') endpoint = last.nextNode()
      if (!endpoint) throw new Error('Missing second paragraph')
      range.setEnd(endpoint, '保留第二段。'.length)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      return selection.toString()
    })
  const excerpt = await selectPassage()
  expect(excerpt).toMatch(/^核对价格和数量。\n+保留第二段。$/)
  const block = excerpt
    .split('\n')
    .map((line) => '> ' + line)
    .join('\n')
  const sourceDraft = '来源草稿\n\n' + block + '\n\n补充要求'
  const quoteHere = page.getByRole('button', { name: '引用到草稿', exact: true })
  await expect(page.locator('.ha-quote-selection')).toBeInViewport({ ratio: 1 })
  await expect(quoteHere).toHaveCSS('min-height', '44px')
  await quoteHere.click()
  await expect(input).toHaveValue(sourceDraft)
  await expect(input).toBeFocused()
  expect(await input.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart))).toBe(
    '补充要求',
  )
  await page.reload()
  await expect(input).toHaveValue(sourceDraft)
  await expect(answer.locator('[data-streamdown="strong"]')).toBeVisible()
  await selectPassage()
  await page.getByRole('button', { name: '引用到其他会话', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '引用到其他会话' })
  await expect(dialog.locator('blockquote')).toHaveText(excerpt)
  await expectDialogFrame(dialog)
  const destination = dialog.getByRole('combobox', { name: '选择目标会话' })
  const insert = dialog.getByRole('button', { name: '引用到草稿' })
  await expect(destination).toContainText('选择目标会话')
  await expect(insert).toBeDisabled()
  await chooseSetting(page, destination, 'Work · 接收摘录的任务')
  await expect(destination).toContainText('Work · 接收摘录的任务')
  await insert.click()
  await expect(page).toHaveURL(origin + '/?mode=work&session=' + target)
  await expect(input).toHaveValue('目标草稿已有文字\n\n' + block + '\n\n')
  await expect(input).toBeFocused()
  expect(runtime.sessions.get(target)?.queue).toEqual([])
  await page.getByRole('button', { name: '排到下一轮' }).click()
  await expect(page.getByRole('region', { name: '下一轮队列' })).toContainText('核对价格')
  gate.emit('release')
  await job.done
  await expect.poll(() => runtime.sessions.get(target)?.runs[1]?.status).toBe('answer')
  expect(received.at(-1)).toContain(block)
  expect(received.at(-1)).not.toContain('未选的开头')
  await expect(page.locator('.ha-question blockquote')).toHaveText(excerpt)
  await page.reload()
  await expect(page.locator('.ha-question blockquote')).toHaveText(excerpt)
  await page.goto(origin + '/?session=' + source)
  await expect(input).toHaveValue(sourceDraft)
  expect(runtime.sessions.get(source)?.runs).toHaveLength(1)
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]),
  ).toEqual([390, 844])
})

test('从历史轮次新开分支、返回起点并在侧聊中独立继续', async ({ page }) => {
  await page.goto('/')
  const input = page.getByRole('textbox', { name: '任务内容' })
  await input.fill('分叉原始议题')
  await input.press('Enter')
  await expect(page.locator('.ha-message-actions').getByRole('button', { name: '从此轮分叉' })).toBeVisible()
  const parent = page.url()
  await input.fill('原会话后续')
  await input.press('Enter')
  await expect(page.getByRole('button', { name: '从此轮分叉' })).toHaveCount(2)
  await page.getByRole('button', { name: '从此轮分叉' }).first().click()
  const back = page.getByRole('link', { name: '返回分叉起点' })
  await expect(back).toBeVisible()
  await expect(page.locator('.ha-question')).toHaveCount(1)
  await input.fill('分支独有结论')
  await input.press('Enter')
  await expect(page.locator('.ha-question').last()).toHaveText('分支独有结论')
  const child = page.url()
  await back.click()
  await expect(page).toHaveURL(new RegExp('#run-'))
  await expect(page.locator('.ha-question').last()).toHaveText('原会话后续')
  await input.fill('/side')
  await input.press('Enter')
  const panel = page.frameLocator('iframe[title="侧聊"]')
  const sideInput = panel.getByRole('textbox', { name: '任务内容' })
  await expect(sideInput).toBeVisible()
  await sideInput.fill('侧聊独有结论')
  await sideInput.press('Enter')
  await expect(panel.locator('.ha-question').last()).toHaveText('侧聊独有结论')
  await expect(page.locator('.ha-question')).toHaveCount(2)
  await page.goto(child)
  await expect(page.locator('.ha-question').last()).toHaveText('分支独有结论')
  await page.goto(parent)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '打开会话导航' }).click()
  await page
    .getByRole('dialog', { name: '会话导航' })
    .getByRole('button', { name: '分支 · 分叉原始议题' })
    .click()
  await expect(page).toHaveURL(child)
  const parentId = new URL(parent).searchParams.get('session')!
  const source = await (await page.request.get('/api/sessions/' + parentId)).json()
  const revised = await page.request.post(
    '/api/sessions/' + parentId + '/runs/' + source.runs[0].id + '/edit',
    { data: { editId: crypto.randomUUID(), cursor: source.cursor, prompt: '已改写的新议题', model: null } },
  )
  expect(revised.ok()).toBe(true)
  await back.click()
  await expect(page.locator('details[open]').filter({ hasText: '分叉时的原始轮次' })).toContainText(
    '分叉原始议题',
  )
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]),
  ).toEqual([390, 844])
})

test('两个浏览器同步另一项 Work 的运行、待交互和阅读标记', async ({ page, onTestFinished }) => {
  const runtime = await createRuntime({
    directory: 'examples/notes',
    database: ':memory:',
    profile: 'scripted',
  })
  const id = crypto.randomUUID(),
    title = '核对报价的工作'
  const run = runtime.sessions.beginWork!(id, title)!
  const server = webServer(runtime, 'apps/web/dist')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const second = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' })
  onTestFinished(async () => {
    await second.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
  })
  const other = await second.newPage()
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/?mode=work'
  await Promise.all([page.goto(url), other.goto(url)])
  await Promise.all([openHistory(page), openHistory(other)])
  const nav = (p: Page) => p.getByRole('complementary', { name: '会话导航' })
  const row = (p: Page) =>
    nav(p)
      .locator('.ha-session-row')
      .filter({ has: p.getByTitle(title, { exact: true }) })
  await expect(row(other)).toContainText('运行中')
  const approvalId = crypto.randomUUID()
  runtime.sessions.append(run, {
    kind: 'approval',
    text: '请审批',
    approval: {
      id: approvalId,
      callId: 'price',
      target: { kind: 'file', operation: 'edit', path: '报价.md' },
    },
  })
  await expect(row(other)).toContainText('待审批')
  runtime.sessions.append(run, { kind: 'approval-decision', text: '已批准', approvalId, allow: true })
  const question = {
    kind: 'question',
    id: crypto.randomUUID(),
    call: 'ask',
    prompt: '币种？',
    options: ['元'],
    status: 'waiting',
  } as const
  runtime.sessions.append(run, {
    kind: 'workflow',
    text: '',
    update: { ...question, options: [...question.options] },
  })
  await expect(row(other)).toContainText('待回复')
  runtime.sessions.append(run, {
    kind: 'workflow',
    text: '',
    update: { ...question, options: ['元'], status: 'answered', answer: '元' },
  })
  runtime.sessions.append(run, {
    kind: 'workflow',
    text: '',
    update: { kind: 'plan', id: 'plan', call: 'pricing', version: 1, steps: ['确认单价'], status: 'review' },
  })
  await expect(row(other)).toContainText('待审计划')
  runtime.sessions.append(run, { kind: 'error', text: '报价源不可用' })
  const markRead = (p: Page) => row(p).getByRole('button', { name: '标为已读 · ' + title })
  const markUnread = (p: Page) => row(p).getByRole('button', { name: '标为未读 · ' + title })
  await expect(markRead(other)).toHaveAttribute('data-failed', 'true')
  await markRead(page).click()
  await expect(markUnread(other)).toBeAttached()
  await markUnread(other).click()
  await expect(markRead(page)).toBeAttached()
  await page.reload()
  await openHistory(page)
  await expect(markRead(page)).toBeAttached()
  await page.bringToFront()
  await row(page).getByTitle(title, { exact: true }).click()
  await expect(page.locator('.ha-answer').last()).toHaveText('报价源不可用')
  await expect(markUnread(other)).toBeAttached()
}, 35_000)

test('手机用 @ 选择现有 PNG，Responses 收到工作区原件并能从轨迹回看', async ({ page, onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-image-browser-'))
  const file = '项目 示意.png',
    pixels = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOcD+1sAAAAASUVORK5CYII='
  await writeFile(join(directory, file), Buffer.from(pixels, 'base64'))
  const bodies: string[] = []
  const adapter = openAIProvider({
    fetch: async (_url, init) => {
      const body = await new Response(init?.body).text()
      bodies.push(body)
      const output =
        bodies.length === 1
          ? [
              {
                type: 'function_call',
                id: 'fc_image',
                call_id: 'read_pic',
                name: 'read_image',
                arguments: JSON.stringify({ path: file }),
                status: 'completed',
              },
            ]
          : [
              {
                type: 'message',
                id: 'msg_image',
                role: 'assistant',
                status: 'completed',
                content: [{ type: 'output_text', text: '已收到项目原图', annotations: [] }],
              },
            ]
      return responsesResult({ status: 'completed', output })
    },
  })
  const settings = await openModelSettings(join(directory, 'settings.json'), [adapter])
  await settings.save({ apiKey: 'fixture' })
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: settings.modelProvider },
  })
  const server = webServer(runtime, 'apps/web/dist', settings)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.2-sol'))
  await page.goto(origin)
  const input = page.getByRole('textbox', { name: '任务内容' })
  await input.fill('查看 @示意')
  await page.getByRole('grid', { name: '引用候选' }).getByRole('button', { name: file }).click()
  await input.press('Enter')
  await expect(page.locator('.ha-answer').last()).toHaveText('已收到项目原图')
  expect(JSON.parse(bodies[0]).input).toContainEqual({ role: 'user', content: '查看 @"' + file + '"' })
  const item = JSON.parse(bodies[1]).input.find(
    (entry: { type: string }) => entry.type === 'function_call_output',
  )
  expect(item.output).toContainEqual({
    type: 'input_image',
    image_url: 'data:image/png;base64,' + pixels,
    detail: 'high',
  })
  await page.reload()
  await page
    .getByRole('button', { name: /查看.*工具调用/ })
    .first()
    .click()
  const details = page.getByRole('dialog', { name: '运行详情' })
  await details.getByRole('button', { name: /read_image/ }).click()
  const original = details.locator('a[href*="image=1"]')
  await expect(original).toBeVisible()
  const raw = await page.request.get(origin + (await original.getAttribute('href')))
  expect((await raw.body()).toString('base64')).toBe(pixels)
})

test('重命名并置顶来源会话，归档后在手机恢复并从分支返回', async ({ page }) => {
  await page.goto('/')
  const input = page.getByRole('textbox', { name: '任务内容' })
  const original = '需要对照的设计草稿'
  const renamed = '设计评审 · 正稿'
  await input.fill(original)
  await input.press('Enter')
  await page.getByRole('button', { name: '从此轮分叉' }).click()
  const source = page.getByRole('link', { name: '返回分叉起点' })
  await source.click()
  await expect(page.locator('.ha-question')).toHaveText(original)
  await input.fill('原草稿还在')
  const row = (title: string) =>
    page.locator('.ha-session-row').filter({ has: page.getByRole('button', { name: title, exact: true }) })
  const menu = page.getByRole('dialog', { name: '会话操作' })
  const more = (title: string) => row(title).getByRole('button', { name: '会话操作' })
  await openHistory(page)
  await more(original).click()
  await menu.getByRole('button', { name: '重命名' }).click()
  const field = menu.getByRole('textbox', { name: '会话名称' })
  await expect(field).toBeFocused()
  await expect(menu).toHaveCSS('border-radius', '16px')
  await expect(field).toHaveCSS('border-radius', '12px')
  await field.fill(' ')
  await expect(menu.getByRole('button', { name: '保存' })).toBeDisabled()
  await field.fill(renamed)
  await field.press('Enter')
  await expect(page.locator('.ha-bar-title')).toHaveText(renamed)
  await expect(page.locator('.ha-question')).toHaveText(original)
  await more(renamed).click()
  await menu.getByRole('button', { name: '置顶' }).click()
  await expect(page.locator('.ha-history-group').first()).toContainText('已置顶')
  await expect(page.locator('.ha-session-row').first()).toContainText(renamed)
  await more(renamed).click()
  await menu.getByRole('button', { name: '归档' }).click()
  await expect(row(renamed)).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('button', { name: '恢复会话' })).toBeVisible()
  await page.reload()
  await expect(input).toHaveValue('原草稿还在')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '打开会话导航' }).click()
  await page.getByRole('button', { name: '查看已归档会话' }).click()
  await more(renamed).click()
  await menu.getByRole('button', { name: '恢复会话' }).click()
  await expect(row(renamed)).toHaveCount(0)
  await page.getByRole('button', { name: '返回当前会话列表' }).click()
  await expect(row(renamed)).toBeVisible()
  await page.getByRole('button', { name: '分支 · ' + original, exact: true }).click()
  await source.click()
  await expect(page.locator('.ha-bar-title')).toHaveText(renamed)
  await expect(input).toHaveValue('原草稿还在')
  await expect(page.locator('.ha-question')).toHaveText(original)
  await expect(input).toBeInViewport({ ratio: 1 })
  expect(
    await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]),
  ).toEqual([390, 844])
})

async function openDirectoryFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-sidebar-'))
  const runtime = await createRuntime({ directory, database: ':memory:', profile: 'scripted' })
  const projects: Workspace[] = []
  for (const name of ['甲项目', '乙项目']) {
    const path = join(directory, name)
    await mkdir(path)
    projects.push(await runtime.workspaces!.add(path))
  }
  const host = webServer(runtime, 'apps/web/dist', undefined, async () => projects[0].directory)
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  function chat(prompt: string, workspaceId?: string) {
    const id = runtime.createSession(workspaceId)
    const run = runtime.sessions.begin(id, 'scripted', prompt)
    runtime.sessions.append(run, { kind: 'answer', text: '已收到' })
    return id
  }
  return {
    origin: 'http://127.0.0.1:' + (host.address() as AddressInfo).port,
    projects,
    runtime,
    chat,
    async close() {
      host.closeAllConnections()
      await new Promise<void>((resolve) => host.close(() => resolve()))
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

test('首页全局搜索合并同会话标题和正文，支持分页、筛选和打开归档的 Work', async ({
  page,
  onTestFinished,
}) => {
  const fixture = await openDirectoryFixture()
  onTestFinished(() => fixture.close())
  const { origin, projects, chat, runtime } = fixture
  const { sessions } = runtime
  const report = chat('行程周报', projects[0].id)
  const id = crypto.randomUUID()
  const work = sessions.beginWork!(id, '整理周报', undefined, projects[1].id)!
  sessions.append(work, { kind: 'answer', text: '周报已生成' })
  sessions.organize!(id, { action: 'archive' })
  for (let index = 0; index < 8; index++) {
    const run = sessions.begin(report, 'model', '更新进度')
    sessions.append(run, { kind: 'answer', text: '行程规划第 ' + index + ' 版' })
  }
  await page.goto(origin)
  await expect(page.getByRole('main').getByText('行程周报')).toBeVisible()
  await page.keyboard.press('Meta+k')
  const panel = page.getByRole('dialog', { name: '全局搜索' })
  const field = panel.getByRole('searchbox')
  await expect(field).toBeFocused()
  await field.fill('行程')
  await expect(panel.locator('.ha-search-snippet')).toHaveCount(6)
  await expect(panel.locator('.ha-search-session strong')).toHaveText(['行程周报'])
  await panel.getByRole('button', { name: '下一页' }).click()
  await expect(panel.locator('.ha-search-snippet')).toHaveText(['行程规划第 1 版', '行程规划第 0 版'])
  const result = panel.getByRole('button', { name: /行程规划第 0 版/ })
  await result.click()
  await expect(panel.locator('pre')).toHaveText('行程规划第 0 版')
  await page.keyboard.press('Escape')
  await expect(result).toBeFocused()
  await field.fill('周报')
  await expect(panel.locator('.ha-search-snippet')).toHaveText(['周报已生成'])
  await expect(panel.locator('.ha-search-session strong')).toHaveCount(2)
  await chooseSetting(page, panel.getByRole('combobox', { name: '筛选工作区' }), '乙项目')
  await expect(panel.locator('.ha-search-session strong')).toHaveText(['整理周报'])
  await expect(panel.getByText(/已归档.*乙项目/)).toBeVisible()
  await expect(panel.locator('.ha-search-snippet')).toHaveText(['周报已生成'])
  await field.press('Enter')
  await expect(page).toHaveURL(origin + '/?mode=work&session=' + id)
  await expect(page.getByRole('button', { name: '恢复会话' })).toBeVisible()
  await expect(page.locator('.ha-answer')).toContainText('周报已生成')
})

test('平铺会话可跨项目拖动，手动顺序在归档、恢复和手机刷新后保留', async ({ page, onTestFinished }) => {
  const fixture = await openDirectoryFixture()
  onTestFinished(() => fixture.close())
  const { projects, origin, chat, runtime } = fixture
  const brief = chat('需求', projects[0].id)
  const price = chat('报价', projects[1].id)
  chat('交稿')
  await page.goto(origin)
  await openHistory(page)
  const nav = page.getByRole('navigation', { name: '会话记录' })
  const rows = nav.locator('.ha-session-row')
  const view = page.getByRole('dialog', { name: '视图选项' })
  const more = (name: string) => rows.filter({ hasText: name }).getByRole('button', { name: '会话操作' })
  const menu = page.getByRole('dialog', { name: '会话操作' })
  await expect(nav.getByRole('heading', { name: '甲项目' })).toBeVisible()
  await page.getByRole('button', { name: '视图选项' }).click()
  await view.getByRole('button', { name: '平铺显示' }).click()
  await page.keyboard.press('Escape')
  await expect(nav.getByRole('heading')).toHaveCount(0)
  await expect(rows).toHaveText(['交稿', '报价', '需求'])
  await rows.last().dragTo(rows.first(), { targetPosition: { x: 35, y: 3 } })
  await expect(rows).toHaveText(['需求', '交稿', '报价'])
  expect(runtime.sessions.get(brief)?.workspaceId).toBe(projects[0].id)
  await more('交稿').click()
  await menu.getByRole('button', { name: '归档' }).click()
  await expect(rows).toHaveText(['需求', '报价'])
  await page.getByRole('button', { name: '查看已归档会话' }).click()
  await page.getByRole('navigation', { name: '已归档' }).getByRole('button', { name: '会话操作' }).click()
  await menu.getByRole('button', { name: '恢复会话' }).click()
  await page.getByRole('button', { name: '返回当前会话列表' }).click()
  await expect(rows).toHaveText(['需求', '交稿', '报价'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await openHistory(page)
  await expect(rows).toHaveText(['需求', '交稿', '报价'])
  await more('报价').click()
  await menu.getByRole('button', { name: '上移' }).click()
  await expect(rows).toHaveText(['需求', '报价', '交稿'])
  await runtime.start(price, '新一轮').done
  await page.reload()
  await openHistory(page)
  await expect(rows).toHaveText(['需求', '报价', '交稿'])
  await page.getByRole('button', { name: '视图选项' }).click()
  await expect(view.getByRole('button', { name: '手动排序' })).toHaveAttribute('aria-pressed', 'true')
  await view.getByRole('button', { name: '最近更新' }).click()
  await page.keyboard.press('Escape')
  await expect(rows).toHaveText(['报价', '交稿', '需求'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('工作区改名与排序同步到另一页，移除时保留草稿和原件，重选文件夹后恢复分组', async ({
  page,
  onTestFinished,
}) => {
  const fixture = await openDirectoryFixture()
  onTestFinished(() => fixture.close())
  const { projects, origin, chat, runtime } = fixture
  const project = projects[0]
  await writeFile(join(project.directory, 'README.md'), '项目说明原件')
  const source = chat('初次沟通', project.id)
  chat('另一项工作', projects[1].id)
  const other = await page.context().newPage()
  await other.goto(origin + '/?session=' + source)
  await page.goto(origin)
  await Promise.all([openHistory(page, true), openHistory(other, true)])
  const picker = page.getByRole('button', { name: /^选择工作区，当前/ })
  const menu = page.getByRole('dialog', { name: '选择工作区', exact: true })
  const actions = page.getByRole('dialog', { name: '工作区操作' })
  const input = page.getByRole('textbox', { name: '任务内容' })
  await picker.click()
  await menu.getByRole('button', { name: /^甲项目/ }).click()
  await input.fill('留在输入框中的内容')
  await picker.click()
  await menu.locator('li').filter({ hasText: '甲项目' }).getByRole('button', { name: '工作区操作' }).click()
  await actions.getByRole('button', { name: '重命名' }).click()
  const rename = actions.getByRole('textbox', { name: '工作区名称' })
  await rename.fill('交付资料')
  await rename.press('Enter')
  await expect(picker).toContainText('交付资料')
  await expect(input).toHaveValue('留在输入框中的内容')
  await expect(other.locator('.ha-nav-workspace')).toContainText('交付资料')
  await page.keyboard.press('Escape')
  const headings = page.getByRole('navigation', { name: '会话记录' }).locator('.ha-project-heading')
  await expect(headings).toHaveText(['乙项目', '交付资料'])
  await headings.last().dragTo(headings.first(), { targetPosition: { x: 18, y: 2 } })
  await expect(headings).toHaveText(['交付资料', '乙项目'])
  await expect(other.locator('.ha-project-heading')).toHaveText(['交付资料', '乙项目'])
  const projectMenu = headings.first().getByRole('button', { name: '工作区操作' })
  await projectMenu.click()
  await actions.getByRole('button', { name: '移除工作区' }).click()
  await expect(actions).toContainText(project.directory)
  await actions.getByRole('button', { name: '取消' }).click()
  await expect(headings.first()).toContainText('交付资料')
  await projectMenu.click()
  await actions.getByRole('button', { name: '移除工作区' }).click()
  await actions.getByRole('button', { name: '移除工作区' }).click()
  await expect(page.getByRole('alert')).toContainText('请为这份草稿重新选择工作区')
  await expect(page.getByRole('button', { name: '发送任务' })).toBeDisabled()
  const stale = await page.request.post(origin + '/api/sessions', { data: { workspaceId: project.id } })
  expect(stale.status()).toBe(400)
  expect(await stale.json()).toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
  await expect(other.locator('.ha-history-group').filter({ hasText: '未分组' })).toContainText('初次沟通')
  await page.reload()
  await expect(input).toHaveValue('留在输入框中的内容')
  await page.setViewportSize({ width: 390, height: 844 })
  await picker.click()
  await expect(menu.getByRole('button', { name: /^交付资料/ })).toHaveCount(0)
  await menu.getByRole('button', { name: '选择文件夹…' }).click()
  await expect(picker).toContainText('交付资料')
  await expect(input).toBeEnabled()
  await expect(input).toHaveValue('留在输入框中的内容')
  await expect(other.locator('.ha-history-group').filter({ hasText: '交付资料' })).toContainText('初次沟通')
  expect(runtime.sessions.get(source)?.workspace?.id).toBe(project.id)
  expect(runtime.sessions.list()).toHaveLength(2)
  expect(await readFile(join(project.directory, 'README.md'), 'utf8')).toBe('项目说明原件')
}, 35_000)
