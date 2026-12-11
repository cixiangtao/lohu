import { test, expect } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLohuServer } from '../apps/server/src/start.ts'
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
    await expect(read('../secrets')).rejects.toThrow()
    const options = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    const session = await (await fetch(api + 'sessions', options)).json()
    const reference = await (await fetch(api + 'sessions/' + session.id + '/reference', options)).json()
    expect(JSON.parse((await read(reference.id)).text)).toMatchObject({ sessionId: session.id, turns: [] })
  } finally {
    await app.close()
    await rm(root, { recursive: true, force: true })
  }
})
