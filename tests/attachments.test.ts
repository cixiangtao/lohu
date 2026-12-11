import { test, expect } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLohuServer } from '../apps/server/src/start.ts'
import { attachmentPrompt, attachmentPromptTitle, splitAttachmentPrompt } from '@lohu/protocol'
import { attachmentStore } from '../apps/server/src/attachments.ts'

test('upload and session selection produce durable attachment handles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-attachments-'))
  const app = await startLohuServer({
    port: 0,
    data: root,
    assets: root,
    managedWorkspaceRoot: join(root, 'workspaces'),
    skillsDirectory: join(root, 'skills'),
  })
  const api = 'http://127.0.0.1:' + app.port + '/api/'
  const read = (id: string) =>
    attachmentStore(join(root, 'attachments'))
      .reader.execute({ id: '1', name: 'read_attachment', args: JSON.stringify({ id }) })
      .then((text) => JSON.parse(text))
  try {
    const response = await fetch(api + 'attachments', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-lohu-filename': 'notes.txt' },
      body: 'research fact',
    })
    expect(response.status).toBe(201)
    const saved = await response.json()
    expect(await read(saved.id)).toMatchObject({ name: 'notes.txt', text: 'research fact' })
    const preview = (id: string) => fetch(api + 'attachments/' + id + '/preview').then((r) => r.json())
    expect(await preview(saved.id)).toEqual({ kind: 'text', excerpt: 'research fact' })
    const store = attachmentStore(join(root, 'attachments'))
    const markup = '<html>' + 'a'.repeat(400) + '</html>'
    const html = await store.save('page.html', Buffer.from(markup))
    expect(await preview(html.id)).toEqual({ kind: 'text', excerpt: markup.slice(0, 240) })
    expect((await fetch(api + 'attachments/' + html.id + '/image')).ok).toBe(false)
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>')
    const image = await store.save('drawing.svg', svg)
    expect(await preview(image.id)).toEqual({ kind: 'image' })
    const content = await fetch(api + 'attachments/' + image.id + '/image')
    expect(content.headers.get('content-type')).toBe('image/svg+xml')
    expect(content.headers.get('content-security-policy')).toContain('sandbox')
    expect(Buffer.from(await content.arrayBuffer())).toEqual(svg)
    expect(await preview((await store.save('archive.zip', Buffer.from([80, 75, 3, 4]))).id)).toEqual({
      kind: 'file',
    })
    expect((await fetch(api + 'attachments/' + crypto.randomUUID() + '/preview')).ok).toBe(false)
    await expect(read('../secrets')).rejects.toThrow()
    const options = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    const session = await (await fetch(api + 'sessions', options)).json()
    const reference = await (await fetch(api + 'sessions/' + session.id + '/reference', options)).json()
    expect(await preview(reference.id)).toEqual({ kind: 'session', excerpt: '' })
    expect(JSON.parse((await read(reference.id)).text)).toMatchObject({ sessionId: session.id, turns: [] })
  } finally {
    await app.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('attachment cards preserve saved handles, labels and the surrounding draft', () => {
  const reference = { id: crypto.randomUUID(), name: 'notes [v2].txt' }
  for (const text of ['', '第一行\n第二行\n', '[untouched] (attachment invalid-id)']) {
    const prompt = attachmentPrompt(text, [reference])
    expect(splitAttachmentPrompt(prompt)).toEqual({ text, attachments: [reference] })
    expect(attachmentPromptTitle(prompt)).toBe(text || reference.name)
  }
  expect(splitAttachmentPrompt(attachmentPrompt('', [reference]) + '随后输入')).toEqual({
    text: '随后输入',
    attachments: [reference],
  })
})
