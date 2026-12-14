// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Button, Dialog, ThemeScope } from './primitives.js'
import { type Run, attachmentPrompt } from '@lohu/protocol'
import { WorkTask } from './work.js'
import { Composer } from './conversation.js'
import { Markdown } from './markdown.js'
import { LocaleScope } from './locale.js'
import { RunTimeline, TokenUsage } from './trace.js'
afterEach(cleanup)

it('merges caller classes and preserves native button semantics', () => {
  render(
    <Button className="px-6" disabled>
      发送
    </Button>,
  )
  const button = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(button.type).toBe('button')
  expect(button.classList.contains('px-6')).toBe(true)
})
it('submits on Enter, preserves Shift+Enter and IME composition', () => {
  const send = vi.fn()
  render(<Composer value="运行" onChange={() => {}} onSend={send} />)
  const input = screen.getByRole('textbox')
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(send).toHaveBeenCalledWith('运行')
})
it('opens a dialog inside its own theme scope', () => {
  render(
    <>
      <ThemeScope theme="light">
        <Button>浅色</Button>
      </ThemeScope>
      <ThemeScope theme="dark">
        <Dialog title="详情" trigger={<Button>打开</Button>}>
          深色内容
        </Dialog>
      </ThemeScope>
    </>,
  )
  fireEvent.click(screen.getByRole('button', { name: '打开' }))
  expect(screen.getByRole('dialog').closest('[data-lohu-theme]')?.getAttribute('data-lohu-theme')).toBe(
    'dark',
  )
})
it('pairs each result by call ID and expands its arguments', () => {
  render(
    <RunTimeline
      run={{
        id: 'r',
        profile: 'model',
        prompt: '读文件',
        status: 'answer',
        events: [
          {
            kind: 'request',
            text: '',
            calls: [
              { id: 'a', name: 'read_file', args: '{"path":"A"}' },
              { id: 'b', name: 'search_text', args: '{}' },
            ],
          },
          { kind: 'result', id: 'b', failed: false, text: '来自 B' },
          { kind: 'result', id: 'a', failed: false, text: '来自 A' },
          { kind: 'answer', text: '完成' },
        ],
      }}
    />,
  )
  const button = screen.getByRole('button', { name: /read_file/ })
  fireEvent.click(button)
  expect(within(button.parentElement!).getByText('来自 A')).toBeTruthy()
  expect(within(button.parentElement!).queryByText('来自 B')).toBeNull()
})

it('renders command text as code while leaving file evidence literal', async () => {
  render(<Markdown>{'运行 `node index.mjs`。'}</Markdown>)
  expect((await screen.findByText('node index.mjs')).tagName).toBe('CODE')
})

it('renders unfinished Markdown and skips model-supplied HTML and image requests', async () => {
  const { rerender } = render(<Markdown streaming>{'**第一步'}</Markdown>)
  expect((await screen.findByText('第一步')).getAttribute('data-streamdown')).toBe('strong')
  rerender(<Markdown>{'<div>隐藏的 HTML</div>\n\n![图片描述](https://example.com/pixel.png)'}</Markdown>)
  expect(screen.queryByText('隐藏的 HTML')).toBeNull()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText('图片描述')).toBeTruthy()
})

it('opens a Work progress summary without replacing the original tool trace', () => {
  render(
    <RunTimeline
      run={{
        id: 'work',
        profile: 'model',
        prompt: '复核资料',
        status: 'running',
        events: [
          {
            kind: 'request',
            text: '',
            calls: [{ id: 'evidence', name: 'read_file', args: '{"path":"notes.md"}' }],
          },
          { kind: 'result', id: 'evidence', text: '原始工具结果', failed: false },
          {
            kind: 'work-summary',
            text: '',
            throughRequest: 1,
            summary: '已核对 notes.md',
            notice: { code: 'WORK_SUMMARY_SAVED', params: { count: 1 } },
          },
        ],
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '已整理前 1 批工具调用' }))
  expect(screen.getByText('已核对 notes.md')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /read_file/ }))
  expect(screen.getByText('原始工具结果')).toBeTruthy()
})

it('formats compact Token usage with the exact count and localized units', () => {
  const usage = { input: 12_500, output: 1, total: 12_501, cachedInput: 0 }
  const view = render(<TokenUsage usage={usage} />)
  expect(within(screen.getByTitle('12,500 Token')).getByText('12.5K Token')).toBeTruthy()
  expect(screen.getByText('0 Token')).toBeTruthy()

  view.rerender(
    <LocaleScope locale="en">
      <TokenUsage usage={usage} />
    </LocaleScope>,
  )
  expect(within(screen.getByTitle('12,500 tokens')).getByText('12.5K tokens')).toBeTruthy()
  expect(screen.getByText('1 token')).toBeTruthy()
  expect(screen.getByText('0 tokens')).toBeTruthy()
})

it('shows model and legacy history compactions and counts each reported request once', () => {
  const record = {
    throughRunId: 'earlier',
    fromRound: 1,
    throughRound: 2,
    turns: 2,
    retainedTurns: 1,
    beforeTokens: 4000,
    afterTokens: 1500,
    summary: '保留配色约定',
  }
  const run: Run = {
    id: 'latest',
    profile: 'model',
    prompt: '继续',
    status: 'answer',
    events: [
      {
        kind: 'manual-compact',
        text: '',
        record: {
          ...record,
          trigger: 'auto',
          method: 'model',
          model: 'fixture-model',
          usage: { input: 90, output: 11, total: 101 },
        },
      },
      { kind: 'usage', text: '', phase: 'run', request: 1, usage: { input: 19, output: 5, total: 24 } },
      { kind: 'answer', text: '完成' },
    ],
  }
  const view = render(<RunTimeline run={run} />)
  expect(screen.getByText(/自动压缩/)).toBeTruthy()
  expect(screen.getByText(/fixture-model/).textContent).toContain('101 Token')
  expect(within(screen.getByLabelText('Token 用量')).getByText('125 Token')).toBeTruthy()
  expect(screen.queryByText(record.summary)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看模型摘要' }))
  expect(screen.getByText(record.summary)).toBeTruthy()

  view.rerender(
    <LocaleScope locale="en">
      <RunTimeline run={{ ...run, events: [{ kind: 'manual-compact', text: '', record }] }} />
    </LocaleScope>,
  )
  expect(screen.getByText(/Manual compaction/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'View local excerpt' })).toBeTruthy()
  expect(screen.queryByLabelText('Token usage')).toBeNull()
})

it('keeps source attachments visible when a prepared Work brief omits their handles', () => {
  const name = 'review-notes.txt'
  const prompt = attachmentPrompt('整理记录', [{ id: crypto.randomUUID(), name }])
  const run: Run = {
    id: 'work',
    profile: 'model',
    status: 'answer',
    prompt,
    events: [{ kind: 'brief', text: '整理本周记录' }],
  }
  const view = render(<WorkTask runs={[run]} />)
  expect(within(screen.getByRole('list', { name: '附件' })).getByTitle(name).textContent).toBe(name)
  view.rerender(<WorkTask runs={[{ ...run, events: [{ kind: 'brief', text: prompt }] }]} />)
  expect(within(screen.getByRole('list', { name: '附件' })).getAllByRole('listitem')).toHaveLength(1)
  expect(screen.queryByText(/\(attachment /)).toBeNull()
})
