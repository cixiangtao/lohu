import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createRuntime, type ModelService } from '@lohu/core'
import { webServer } from '@lohu/server'
import { expect, test } from 'vitest'

test('文件树绑定会话目录，显式交付从磁盘读取 PDF 原件并拒绝跨目录读取', async ({ onTestFinished }) => {
  const parent = await mkdtemp(join(tmpdir(), 'lohu-files-'))
  const directory = join(parent, 'work')
  const other = join(parent, 'other')
  await Promise.all([mkdir(join(directory, 'dist'), { recursive: true }), mkdir(other)])
  const path = 'dist/报告 1.pdf'
  const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 255, 17])])
  await writeFile(join(directory, path), bytes)
  await writeFile(join(other, 'private.txt'), 'private')
  await symlink(other, join(directory, 'alias'), 'dir')
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      return last.role === 'tool'
        ? { kind: 'answer', text: last.text }
        : {
            kind: 'tools',
            text: '',
            calls: [{ id: 'present', name: 'present_file', args: JSON.stringify({ path }) }],
          }
    },
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  const server = webServer(runtime, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    await runtime.close()
    await rm(parent, { recursive: true, force: true })
  })
  const id = crypto.randomUUID()
  await runtime.createWork({ taskId: id, prompt: '交付 PDF' }).done
  expect(runtime.sessions.get(id)?.runs[0].events.find((e) => e.kind === 'result')).toMatchObject({
    failed: false,
    artifact: path,
  })
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/sessions/'
  const fetchFile = (session: string, route: string, path: string, download = false) =>
    fetch(root + session + '/' + route + '?' + new URLSearchParams({ path, download: download ? '1' : '0' }))
  expect(await (await fetchFile(id, 'files', '.')).json()).toEqual([{ kind: 'directory', name: 'dist' }])
  expect(await (await fetchFile(id, 'files', 'dist')).json()).toEqual([{ kind: 'file', name: '报告 1.pdf' }])
  const original = await fetchFile(id, 'file', path)
  expect(original.headers.get('content-type')).toBe('application/pdf')
  expect(original.headers.get('content-disposition')).toContain('inline')
  expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes)
  const download = await fetchFile(id, 'file', path, true)
  expect(download.headers.get('content-disposition')).toContain("attachment; filename*=UTF-8''")
  await download.arrayBuffer()
  for (const invalid of [
    '../other/private.txt',
    'alias/private.txt',
    join(other, 'private.txt'),
    'dist',
    'missing',
  ])
    expect((await fetchFile(id, 'file', invalid)).ok).toBe(false)
  const workspace = await runtime.workspaces!.add(other)
  const chat = runtime.createSession(workspace.id)
  expect(await (await fetchFile(chat, 'files', '.')).json()).toEqual([{ kind: 'file', name: 'private.txt' }])
  expect((await fetchFile(chat, 'file', path)).ok).toBe(false)
})
