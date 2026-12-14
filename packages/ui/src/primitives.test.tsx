// @vitest-environment jsdom
import { createRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CheckboxField, DialogBody, ModeSwitch, SearchInput, SegmentedControl, ThemeScope } from './index.js'

afterEach(cleanup)

it('forwards the search ref and keyboard events to the input inside its group', () => {
  const ref = createRef<HTMLInputElement>()
  const key = vi.fn()
  render(<SearchInput ref={ref} aria-label="查找" groupClassName="search" maxLength={80} onKeyDown={key} />)
  const input = screen.getByRole('searchbox', { name: '查找' })
  expect(input).toBe(ref.current)
  expect(input.closest('.search')?.getAttribute('data-slot')).toBe('input-group')
  expect(ref.current?.maxLength).toBe(80)
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(key.mock.calls[0][0].nativeEvent.isComposing).toBe(true)
})

it('preserves label activation, controlled state and disabled semantics in dialog fields', () => {
  const change = vi.fn()
  const field = (checked: boolean) => (
    <DialogBody className="panel">
      <CheckboxField
        label="保留草稿"
        checked={checked}
        disabled={checked}
        onChange={(e) => change(e.target.checked)}
      />
    </DialogBody>
  )
  const { rerender } = render(field(false))
  const input = screen.getByRole('checkbox', { name: '保留草稿' })
  expect(input.closest('.ha-dialog-body.panel')).toBeTruthy()
  fireEvent.click(screen.getByText('保留草稿'))
  expect(change).toHaveBeenCalledWith(true)
  rerender(field(true))
  expect(screen.getByRole('checkbox', { checked: true })).toBe(input)
  fireEvent.click(screen.getByText('保留草稿'))
  expect(change).toHaveBeenCalledTimes(1)
})

it('keeps a required selection and supports an empty string as a real option', () => {
  const update = vi.fn()
  render(
    <SegmentedControl
      aria-label="筛选"
      value="open"
      items={[
        { value: '', label: '全部' },
        { value: 'open', label: '待办' },
      ]}
      onValueChange={update}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '待办' }))
  expect(update).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  expect(update).toHaveBeenCalledWith('')
})

it('keeps the workbench mode controlled and respects an unavailable Work mode', () => {
  const change = vi.fn()
  const view = (enabled: boolean) => (
    <ThemeScope>
      <ModeSwitch mode="chat" workEnabled={enabled} onChange={change} />
    </ThemeScope>
  )
  const { rerender } = render(view(false))
  const work = screen.getByRole('button', { name: 'Work' })
  fireEvent.click(work)
  expect(change).not.toHaveBeenCalled()
  rerender(view(true))
  fireEvent.click(work)
  expect(change).toHaveBeenCalledWith('work')
  expect(screen.getByRole('button', { name: 'Chat', pressed: true })).toBeTruthy()
})
