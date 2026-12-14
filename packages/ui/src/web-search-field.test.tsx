// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { WebSearchSettings } from '@lohu/protocol'
import { LocaleScope } from './locale.js'
import { ModelConnections, type ModelConnection } from './model-settings.js'
import { WebSearchField } from './web-search-field.js'

afterEach(cleanup)

const connection: ModelConnection = {
  id: 'anthropic',
  name: 'Anthropic',
  hasApiKey: true,
  supportsWebSearch: true,
  models: [{ id: 'dept/alpha', label: 'Alpha' }],
  load: async () => ({ hasApiKey: true }),
  save: async () => {},
  test: async () => {},
}

async function choose(name: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name }))
  const item = await screen.findByRole('option', { name: option })
  fireEvent.pointerDown(item)
  fireEvent.click(item)
}

it('only offers connected search providers, saves a qualified model and restores follow mode', async () => {
  const saved = vi.fn()
  const providers = [
    connection,
    { ...connection, id: 'b', name: 'Disconnected', hasApiKey: false },
    { ...connection, id: 'c', name: 'Unsupported', supportsWebSearch: false },
  ]
  function Settings() {
    const [settings, setSettings] = useState<WebSearchSettings>()
    return (
      <WebSearchField
        connections={providers}
        settings={settings}
        save={async (value) => {
          saved(value)
          setSettings(value ?? undefined)
        }}
      />
    )
  }
  render(<Settings />)
  expect(screen.getByRole('combobox', { name: '联网搜索' }).textContent).toContain('跟随对话模型')
  await choose('联网搜索', '指定模型')
  const save = () => screen.getByRole('button', { name: '保存搜索设置' })
  expect(save().hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('combobox', { name: '联网搜索模型' }))
  const options = await screen.findAllByRole('option')
  expect(options.map((item) => item.textContent)).toEqual(['Anthropic · Alpha', 'Anthropic · 其他模型 ID'])
  fireEvent.pointerDown(options[0])
  fireEvent.click(options[0])
  fireEvent.click(save())
  await screen.findByText('已保存搜索设置。')
  expect(saved).toHaveBeenCalledWith({ mode: 'fixed', model: 'anthropic/dept/alpha' })
  await choose('联网搜索', '跟随对话模型')
  fireEvent.click(save())
  await screen.findByText('已保存搜索设置。')
  expect(saved).toHaveBeenLastCalledWith(null)
})

it('edits a manual fallback model and preserves the draft on a save failure', async () => {
  const save = vi.fn().mockRejectedValue(new Error('Cannot save'))
  render(
    <LocaleScope locale="en">
      <WebSearchField
        connections={[{ ...connection, id: 'openai', name: 'OpenAI' }]}
        settings={{ mode: 'fallback', model: 'original' }}
        save={save}
      />
    </LocaleScope>,
  )
  expect(screen.getByText(/Search errors never trigger a switch/)).toBeTruthy()
  const model = screen.getByRole('textbox', { name: 'OpenAI model ID' })
  expect(screen.getByDisplayValue('original')).toBe(model)
  fireEvent.change(model, { target: { value: 'invalid id' } })
  const button = screen.getByRole('button', { name: 'Save search settings' })
  expect(button.hasAttribute('disabled')).toBe(true)
  fireEvent.change(model, { target: { value: ' new-model ' } })
  fireEvent.click(button)
  await screen.findByText('Cannot save')
  expect(save).toHaveBeenCalledWith({ mode: 'fallback', model: 'new-model' }, expect.any(AbortSignal))
  expect(screen.getByDisplayValue('new-model')).toBe(model)
})

it('warns before removing the connection selected for search', async () => {
  const remove = vi.fn()
  render(
    <ModelConnections
      connections={[{ ...connection, remove }]}
      initialConnection={connection.id}
      webSearch={{ settings: { mode: 'fixed', model: 'anthropic/dept/alpha' }, save: vi.fn() }}
    />,
  )
  const button = await screen.findByRole('button', { name: '移除连接' })
  // jsdom does not lay out or scroll the confirmation fieldset.
  const prototype = HTMLFieldSetElement.prototype
  const previous = Object.getOwnPropertyDescriptor(prototype, 'scrollIntoView')
  try {
    prototype.scrollIntoView = vi.fn()
    fireEvent.click(button)
    expect(screen.getByText('移除后，联网搜索将恢复为跟随对话模型。')).toBeTruthy()
    expect(remove).not.toHaveBeenCalled()
  } finally {
    if (previous) Object.defineProperty(prototype, 'scrollIntoView', previous)
    else Reflect.deleteProperty(prototype, 'scrollIntoView')
  }
})
