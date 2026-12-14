// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Gallery } from './gallery.js'

beforeEach(() => {
  // The real conversation scrolls to the most recent turn on mount.
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('sends a local reply, preserves it across source and theme changes, and resets the example', () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  history.replaceState(null, '', '#unknown')
  const { container } = render(<Gallery />)
  const input = screen.getByRole('textbox', { name: '任务内容' })
  fireEvent.change(input, { target: { value: '午餐自带' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.getByText(/这是模拟回复/)).toBeTruthy()
  expect(screen.getByText('午餐自带')).toBeTruthy()
  click('示例源码')
  expect(screen.getByText(/function ComposerExample/)).toBeTruthy()
  click('切换到深色')
  click('青绿')
  click('预览')
  expect(container.querySelector('[data-lohu-theme="dark"][data-lohu-accent="teal"]')).toBeTruthy()
  expect(screen.getByText('午餐自带')).toBeTruthy()
  click('重置')
  expect(screen.queryByText('午餐自带')).toBeNull()
  expect(request).not.toHaveBeenCalled()
})

it('opens a component link directly and pairs every catalog entry with its source', async () => {
  history.replaceState(null, '', '#Inspector')
  render(<Gallery />)
  click('read_file 完成')
  expect(screen.getByText(/周六 08:30 在北门集合/)).toBeTruthy()
  for (const link of screen.getAllByRole('link')) {
    const name = link.getAttribute('href')!.slice(1)
    fireEvent.click(link)
    await screen.findByRole('heading', { name, level: 1 })
    click('示例源码')
    expect(screen.getByText(new RegExp('function ' + name + 'Example'))).toBeTruthy()
    click('预览')
  }
})

it('keeps dialog actions local and reflects the result in the preview', () => {
  history.replaceState(null, '', '#Dialog')
  render(<Gallery />)
  click('置顶会话')
  click('确认')
  expect(screen.getByText('项目周报 · 已置顶')).toBeTruthy()
  click('会话详情')
  expect(screen.getByText('当前状态 · 已置顶')).toBeTruthy()
})
