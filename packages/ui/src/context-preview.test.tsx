// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ContextBudgetDetails, ContextPreview } from './context-preview.js'
import { LocaleScope } from './locale.js'

afterEach(cleanup)

const budget = {
  inputLimit: 96_000,
  estimatedInput: 19_200,
  retainedTurns: 0,
  summarizedTurns: 0,
  omittedTurns: 0,
  clippedToolResults: 2,
  historyLookup: 'session' as const,
}

it('首轮只摘录工具结果时，轨迹说明具体变化且不显示保留零轮', () => {
  render(<ContextBudgetDetails budget={budget} request={3} />)
  expect(screen.getByText('请求 3 · 工具结果摘录')).toBeTruthy()
  expect(screen.getByText('截短 2 条工具结果')).toBeTruthy()
  expect(screen.queryByText('保留 0 轮对话')).toBeNull()
  expect(screen.getByText('模型可按需查回本会话的文字原文。')).toBeTruthy()
})

it('工具摘录不触发对话警示，省略或摘录对话时同步更新可见标签、悬浮说明和辅助说明', () => {
  const preview = (summarizedTurns: number, omittedTurns: number) => (
    <LocaleScope locale="en">
      <ContextPreview
        state={{
          status: 'ready',
          analysis: {
            contextWindow: null,
            tokens: { instructions: 0, toolDefinitions: 0, history: 200, toolHistory: 19_000, draft: 0 },
            budget: {
              ...budget,
              retainedTurns: 1,
              summarizedTurns,
              omittedTurns,
              clippedToolResults: summarizedTurns ? 0 : 2,
            },
          },
        }}
      />
    </LocaleScope>
  )
  const view = render(preview(0, 0))
  const trigger = screen.getByRole('button', { name: 'Context analysis' })
  expect(trigger.textContent).toBe('Input 20%')
  expect(trigger.title).toBe('20% of input limit')
  expect(trigger.getAttribute('aria-description')).toBe(trigger.title)
  for (const [summarized, omitted] of [
    [1, 0],
    [0, 1],
  ]) {
    view.rerender(preview(summarized, omitted))
    expect(trigger.textContent).toContain('Shorter history')
    expect(trigger.title).toContain('Shorter history')
    expect(trigger.getAttribute('aria-description')).toBe(trigger.title)
  }
})
