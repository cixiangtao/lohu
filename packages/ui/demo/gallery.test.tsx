// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { foundations, items } from './catalog.js'
import { Gallery } from './gallery.js'

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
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
  history.replaceState(null, '', '#Composer')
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

it('covers every base module and keeps public examples aligned with the catalog', () => {
  const controls = Object.keys(import.meta.glob('../src/components/*.tsx'))
  const names = foundations.flatMap((section) => section.items.map((item) => item.name))
  for (const path of controls) {
    const file = path.split('/').pop()!.replace('.tsx', '')
    const name = file
      .split('-')
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join('')
    expect(names, path).toContain(name)
  }
  const files = Object.keys(import.meta.glob('./examples/*.tsx'))
  expect(items.map((item) => './examples/' + item.name + '.tsx').sort()).toEqual(files.sort())
  for (const item of items) expect(item.source).toContain("from '@lohu/ui'")
})

it('renders every example from its catalog link and shows the matching source', async () => {
  render(<Gallery />)
  const links = within(screen.getByRole('navigation', { name: '组件目录' })).getAllByRole('link')
  expect(links).toHaveLength(items.length)
  for (const link of links) {
    const name = link.getAttribute('href')!.slice(1)
    fireEvent.click(link)
    await screen.findByRole('heading', { name: new RegExp('^' + name + ' '), level: 1 })
    click('示例源码')
    expect(screen.getByText(new RegExp('function ' + name + 'Example'))).toBeTruthy()
    click('预览')
  }
})

it('starts with a primitive, filters Chinese and English names and handles keyboard navigation', async () => {
  history.replaceState(null, '', '#unknown')
  render(<Gallery />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Button')
  const search = screen.getByRole('searchbox', { name: '搜索组件' })
  fireEvent.change(search, { target: { value: '基础组件' } })
  const count = foundations.flatMap(({ items }) => items).length
  expect(screen.getAllByRole('link')).toHaveLength(count)
  expect(screen.getByRole('heading', { level: 2, name: /基础组件/ }).textContent).toBe(
    '基础组件' + count + ' 个示例',
  )
  fireEvent.change(search, { target: { value: '不存在' } })
  expect(screen.getByText(/没有找到组件/)).toBeTruthy()
  fireEvent.change(search, { target: { value: '复选框' } })
  expect(screen.getByRole('link').getAttribute('href')).toBe('#CheckboxField')
  fireEvent.change(search, { target: { value: 'insPEctor' } })
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(location.hash).toBe('#unknown')
  fireEvent.keyDown(search, { key: 'Enter' })
  await screen.findByRole('heading', { name: /Inspector/, level: 1 })
  click('read_file 完成')
  expect(screen.getByText(/周六 08:30 在北门集合/)).toBeTruthy()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.getAllByRole('link')).toHaveLength(items.length)
  fireEvent.click(screen.getByRole('link', { name: /SegmentedControl/ }))
  await screen.findByRole('heading', { name: /SegmentedControl/, level: 1 })
  click('全部')
  expect(screen.getByText('共有 5 项任务')).toBeTruthy()
})

it('keeps dialog actions local and reflects the result in the preview', () => {
  history.replaceState(null, '', '#Dialog')
  render(<Gallery />)
  click('置顶会话')
  click('确认')
  expect(screen.getByText('项目周报 · 已置顶')).toBeTruthy()
  click('重置')
  expect(screen.getByText('项目周报 · 未置顶')).toBeTruthy()
})

it('opens a filtered mobile catalog and closes it after selecting a control', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  render(<Gallery />)
  click('选择组件')
  const search = await screen.findByRole('searchbox', { name: '搜索组件' })
  fireEvent.change(search, { target: { value: '复选框' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  await screen.findByRole('heading', { name: /CheckboxField/, level: 1 })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByText('完成时提醒我'))
  expect(screen.getByText('已关闭提醒。')).toBeTruthy()
  click('重置')
  expect(screen.getByRole('checkbox', { name: '完成时提醒我', checked: true })).toBeTruthy()
})
