import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { test } from 'vitest'
import { startLohuServer } from '@lohu/server/start'

test('切换单个模型的上下文窗口立即刷新预览，重载后保留选择，不发送草稿', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-window-'))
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
  const saved = await page.request.post('/api/model-settings', {
    data: { provider: 'openai', apiKey: 'fixture' },
  })
  expect(saved.ok()).toBe(true)
  let sends = 0
  await page.route('/api/sessions', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    sends++
    return route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('hala.model', 'gpt-6.1-terra'))
  await page.goto('/')
  const draft = page.getByRole('textbox', { name: '任务内容' })
  const send = page.getByRole('button', { name: '发送任务' })
  await draft.fill('整理下新闻')
  const trigger = page.getByRole('button', { name: '上下文分析' })
  const dialog = page.getByRole('dialog', { name: '上下文分析' })
  const meter = dialog.getByRole('meter')
  const mode = dialog.getByRole('combobox', { name: '窗口模式' })
  const save = dialog.getByRole('button', { name: '保存窗口' })
  async function saveAndClose(submit: () => Promise<void>, fail = false) {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(
      '/api/model-settings',
      async (route) => {
        await gate
        if (fail) await route.fulfill({ status: 500, json: { error: '窗口保存失败' } })
        else await route.continue()
      },
      { times: 1 },
    )
    try {
      await Promise.all([page.waitForRequest('/api/model-settings'), submit()])
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(send).toBeDisabled()
      await draft.press('Enter')
      await trigger.click()
      await expect(mode).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } finally {
      release()
    }
    await expect(send).toBeEnabled()
    await expect(draft).toHaveValue('整理下新闻')
  }
  await trigger.click()
  await expect(meter).toHaveAttribute('max', '475000')
  await expect(dialog.getByText('内置配置')).toBeVisible()
  await mode.click()
  await page.getByRole('option', { name: /^扩展/ }).click()
  await save.click()
  await expect(meter).toHaveAttribute('max', '922000')
  await expect(dialog.getByText('当前输入预算受接口的输入上限限制。')).toBeVisible()
  await mode.click()
  await page.getByRole('option', { name: '自定义' }).click()
  const input = dialog.getByRole('textbox', { name: '自定义上下文窗口' })
  await input.fill('1050001')
  await expect(save).toBeDisabled()
  await input.fill('272000')
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await saveAndClose(() => input.press('Enter'))
  await trigger.click()
  await expect(meter).toHaveAttribute('max', '258400')
  await expect(draft).toHaveValue('整理下新闻')
  await page.reload()
  await trigger.click()
  await expect(input).toHaveValue('272000')
  await mode.click()
  await page.getByRole('option', { name: /^标准/ }).click()
  await saveAndClose(() => save.click(), true)
  await expect(page.getByText('窗口保存失败')).toBeVisible()
  await trigger.click()
  await expect(input).toHaveValue('272000')
  await mode.click()
  await page.getByRole('option', { name: /^标准/ }).click()
  await save.click()
  await expect(meter).toHaveAttribute('max', '475000')
  await expect(page.getByText('窗口保存失败')).toHaveCount(0)
  expect(sends).toBe(0)
})
