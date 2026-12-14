// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { items } from './catalog.js'
import { Gallery } from './gallery.js'

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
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

it('pairs each component file with exactly one example that directly imports it', () => {
  const files = Object.keys(import.meta.glob('../src/components/*.tsx'))
  const examples = Object.keys(import.meta.glob('./examples/*.tsx'))
  expect(items.map((item) => '../src/components/' + item.file).sort()).toEqual(files.sort())
  expect(items.map((item) => './examples/' + item.name + '.tsx').sort()).toEqual(examples.sort())
  for (const item of items) {
    expect(item.source, item.file).toBeTruthy()
    expect(item.example, item.name).toContain("from '#components/" + item.file.slice(0, -4) + "'")
  }
})

it('renders the complete catalog on one page with matching links and no extra demos', () => {
  history.replaceState(null, '', '#Composer')
  render(<Gallery />)
  const links = within(screen.getByRole('navigation')).getAllByRole('link')
  const samples = screen.getAllByRole('article')
  expect(links.map((link) => link.getAttribute('href'))).toEqual(items.map((item) => '#' + item.name))
  expect(samples.map((sample) => sample.id)).toEqual(items.map((item) => item.name))
  for (const sample of samples) {
    const card = sample.querySelector(':scope > [data-slot="card"]')
    expect(card?.querySelector('[data-slot="card-header"] h3')?.id).toBe(sample.id + '-name')
    expect(card?.querySelector('[data-slot="card-content"]')?.childElementCount).toBeGreaterThan(0)
  }
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(items.length + ' 个组件')
  const buttons = within(screen.getByRole('article', { name: 'Button 按钮' }))
  expect(
    buttons.getAllByRole('button', { name: 'destructive' }).map((node) => node.hasAttribute('disabled')),
  ).toEqual([false, true])
  expect(screen.queryByRole('textbox', { name: '任务内容' })).toBeNull()
})

it('keeps edits across theme and source changes and resets just one component', () => {
  const { container } = render(<Gallery />)
  const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: '默认输入框' })
  fireEvent.change(input(), { target: { value: '示例' } })
  click('收藏')
  click('Input 源码')
  expect(screen.getByText('components/input.tsx')).toBeTruthy()
  expect(screen.getByText(/function Input\(/)).toBeTruthy()
  click('示例源码')
  expect(screen.getByText(/function InputExample/)).toBeTruthy()
  click('切换到深色')
  click('青绿')
  expect(container.querySelector('[data-lohu-theme="dark"][data-lohu-accent="teal"]')).toBeTruthy()
  expect(input().value).toBe('示例')
  click('重置 Input')
  expect(input().value).toBe('')
  expect(screen.getByRole('button', { name: '收藏', pressed: true })).toBeTruthy()
})

it('finds links by label, file and component name and skips Enter during composition', async () => {
  render(<Gallery />)
  const nav = within(screen.getByRole('navigation'))
  const search = nav.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'Inspector' } })
  expect(nav.getByText(/没有找到组件/)).toBeTruthy()
  for (const value of ['复选框', 'checkbox-field.tsx', 'checkBoxField']) {
    fireEvent.change(search, { target: { value } })
    expect(nav.getByRole('link').getAttribute('href')).toBe('#CheckboxField')
  }
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(location.hash).toBe('')
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(await nav.findByRole('link', { current: 'location' })).toBeTruthy()
  expect(location.hash).toBe('#CheckboxField')
  // The user may scroll away from the last link without changing the URL.
  const sample = screen.getByRole('article', { name: 'CheckboxField 复选框' })
  const scroll = vi.fn()
  sample.scrollIntoView = scroll
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(nav.getAllByRole('link')).toHaveLength(items.length)
})

it('opens the actual dialog and sheet primitives inside the gallery theme', () => {
  render(<Gallery />)
  click('切换到深色')
  click('打开对话框')
  const dialog = screen.getByRole('dialog', { name: '确认对话框' })
  expect(dialog.getAttribute('data-slot')).toBe('dialog-content')
  expect(dialog.closest('[data-lohu-theme="dark"]')).toBeTruthy()
  click('取消')
  click('顶部')
  const sheet = screen.getByRole('dialog', { name: '顶部抽屉' })
  expect(sheet.getAttribute('data-slot')).toBe('sheet-content')
  expect(sheet.getAttribute('data-side')).toBe('top')
})

it('closes the mobile catalog when activating a link without clearing other previews', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  render(<Gallery />)
  click('收藏')
  click('选择组件')
  const search = await screen.findByRole('searchbox', { name: '搜索组件' })
  fireEvent.change(search, { target: { value: '复选框' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  await screen.findByRole('button', { name: '选择组件' })
  expect(location.hash).toBe('#CheckboxField')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: '收藏', pressed: true })).toBeTruthy()
})
