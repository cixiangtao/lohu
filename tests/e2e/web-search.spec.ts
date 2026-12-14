import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { test } from 'vitest'
import type { RuntimeInfo } from '@lohu/protocol'
import { startLohuServer } from '@lohu/server/start'

test('手机上指定联网搜索模型，刷新后保留设置并可恢复跟随对话模型', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-search-settings-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const app = await startLohuServer({
    port: 0,
    data: root,
    assets: join(process.cwd(), 'apps/web/dist'),
    managedWorkspaceRoot: join(root, 'workspaces'),
    skillsDirectory: join(root, 'skills'),
  })
  onTestFinished(() => app.close())
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + app.port,
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
  })
  for (const provider of ['openai', 'anthropic']) {
    const response = await page.request.post('/api/model-settings', {
      data: { provider, apiKey: 'fixture-' + provider },
    })
    expect(response.ok()).toBe(true)
  }
  await page.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.2-sol'))
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  const mode = settings.getByRole('combobox', { name: '联网搜索', exact: true })
  const model = settings.getByRole('combobox', { name: '联网搜索模型' })
  async function openSettings() {
    await page.getByRole('button', { name: '打开会话导航' }).click()
    const navigation = page.getByRole('dialog', { name: '会话导航' })
    await navigation.getByRole('button', { name: '设置', exact: true }).click()
    await settings.getByRole('tab', { name: '模型接入' }).click()
  }
  async function save() {
    await settings.getByRole('button', { name: '保存搜索设置' }).click()
    await expect(settings.getByText('已保存搜索设置。')).toBeVisible()
    const config = (await (await page.request.get('/api/config')).json()) as RuntimeInfo
    return config.modelSettings?.webSearch
  }

  await page.goto('/')
  await openSettings()
  await expect(mode).toContainText('跟随对话模型')
  await mode.click()
  await page.getByRole('option', { name: '指定模型' }).click()
  await model.click()
  await page.getByRole('option', { name: 'Anthropic · Claude Sonnet 5.5' }).click()
  expect(await save()).toEqual({ mode: 'fixed', model: 'anthropic/claude-sonnet-5-5' })
  await page.reload()
  await openSettings()
  await expect(mode).toContainText('指定模型')
  await expect(model).toContainText('Anthropic · Claude Sonnet 5.5')
  expect(await settings.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  await mode.click()
  await page.getByRole('option', { name: '跟随对话模型' }).click()
  expect(await save()).toBeUndefined()
  await expect(model).toHaveCount(0)

  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.getByRole('button', { name: '打开运行详情' }).click()
  await page.getByRole('tab', { name: '可用工具' }).click()
  const tools = page.getByRole('list', { name: '可用工具' })
  await expect(tools.getByRole('listitem').filter({ hasText: 'web_search' })).toContainText('gpt-6.2-sol')
})
