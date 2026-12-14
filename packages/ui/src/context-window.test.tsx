// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ContextAnalysis } from '@lohu/protocol'
import { ContextPreview } from './context-preview.js'
import { ContextWindow } from './context-window.js'
import { LocaleScope } from './locale.js'

afterEach(cleanup)

const analysis: ContextAnalysis = {
  contextWindow: 1_050_000,
  windowPolicy: { source: 'preset', standard: 272_000, extended: 1_050_000 },
  budget: {
    resolvedWindow: 272_000,
    inputLimit: 258_400,
    estimatedInput: 20,
    retainedTurns: 0,
    summarizedTurns: 0,
    omittedTurns: 0,
    clippedToolResults: 0,
  },
  tokens: { instructions: 20, toolDefinitions: 0, history: 0, toolHistory: 0, draft: 0 },
}

it('separates capacity, active window and reserve without submitting the composer on save', async () => {
  const send = vi.fn()
  const save = vi.fn().mockRejectedValue(new Error('Cannot save'))
  const model = 'custom/dept/model'
  const preview = (model: string) => (
    <form onSubmit={send}>
      <ContextPreview state={{ status: 'ready', analysis }} windowSettings={{ model, save }} />
    </form>
  )
  const { rerender } = render(preview(model))
  fireEvent.click(screen.getByRole('button', { name: '上下文分析' }))
  expect(await screen.findByText('内置配置')).toBeTruthy()
  for (const amount of ['1.05M', '272K', '258.4K', '13.6K'])
    expect(screen.getByText(amount + ' Token')).toBeTruthy()
  fireEvent.click(screen.getByRole('combobox', { name: '窗口模式' }))
  const options = await screen.findAllByRole('option')
  expect(options.map((item) => item.textContent)).toEqual([
    '标准 · 272K Token',
    '扩展 · 1.05M Token',
    '自定义',
  ])
  fireEvent.pointerDown(options[2])
  fireEvent.click(options[2])
  const input = screen.getByRole('textbox', { name: '自定义上下文窗口' })
  const submit = screen.getByRole('button', { name: '保存窗口' })
  for (const value of ['1023', '1e5', '12345.5', '1050001']) {
    fireEvent.change(input, { target: { value } })
    expect(submit.hasAttribute('disabled')).toBe(true)
  }
  fireEvent.change(input, { target: { value: '128000' } })
  fireEvent.click(submit)
  expect((await screen.findByRole('alert')).textContent).toBe('Cannot save')
  expect(save).toHaveBeenCalledWith({ model, window: 128_000 }, expect.any(AbortSignal))
  expect(send).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('128000')).toBe(input)
  rerender(preview('custom/other'))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('allows a manual model to return to fallback without offering unsupported extended mode', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <LocaleScope locale="en">
      <ContextWindow
        analysis={{
          contextWindow: null,
          windowPolicy: { source: 'fallback', standard: null, preference: 128_000 },
          tokens: analysis.tokens,
        }}
        settings={{ model: 'unknown', save }}
      />
    </LocaleScope>,
  )
  expect(screen.getByText('Manual')).toBeTruthy()
  expect(screen.getByDisplayValue('128000')).toBeTruthy()
  fireEvent.click(screen.getByRole('combobox', { name: 'Window mode' }))
  const options = await screen.findAllByRole('option')
  expect(options.map((item) => item.textContent)).toEqual(['Standard · Fallback', 'Custom'])
  fireEvent.pointerDown(options[0])
  fireEvent.click(options[0])
  fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
  expect(save).toHaveBeenCalledWith({ model: 'unknown', window: null }, expect.any(AbortSignal))
})
