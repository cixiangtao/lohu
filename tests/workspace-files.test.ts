import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createRuntime, type ModelService } from '@lohu/core'
import { webServer } from '@lohu/server'
import type { WorkspacePreview } from '@lohu/protocol'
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
    for (const route of ['file', 'preview']) expect((await fetchFile(id, route, invalid)).ok).toBe(false)
  const workspace = await runtime.workspaces!.add(other)
  const chat = runtime.createSession(workspace.id)
  expect(await (await fetchFile(chat, 'files', '.')).json()).toEqual([{ kind: 'file', name: 'private.txt' }])
  expect((await fetchFile(chat, 'file', path)).ok).toBe(false)
})

test('预览按 UTF-8 字节分页，拒绝混读不同版本并保留原件下载', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-file-pages-'))
  const runtime = await createRuntime({ directory, database: ':memory:', profile: 'scripted' })
  const session = runtime.createSession()
  const server = webServer(runtime, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/sessions/' + session + '/'
  const request = (route: string, path: string, extra: Record<string, string> = {}) =>
    fetch(base + route + '?' + new URLSearchParams({ path, ...extra }))
  const content = '# 报告\r\n' + '🙂中文'.repeat(7800) + '\n最后一行'
  await writeFile(join(directory, '报告.md'), content)
  const first = (await (await request('preview', '报告.md')).json()) as WorkspacePreview
  expect(first).toMatchObject({ kind: 'markdown', size: Buffer.byteLength(content), text: '# 报告\r\n' })
  let combined = first.text
  let next = first.next
  let pages = 1
  while (next !== undefined) {
    const response = await request('preview', '报告.md', { revision: first.revision, offset: String(next) })
    expect(response.status).toBe(200)
    const page = (await response.json()) as WorkspacePreview
    expect(page.revision).toBe(first.revision)
    expect(Buffer.byteLength(page.text!)).toBeLessThanOrEqual(32768)
    combined += page.text!
    next = page.next
    pages++
  }
  expect(pages).toBeGreaterThan(2)
  expect(combined).toBe(content)
  for (const offset of ['-1', '1.3', 'NaN', '9999999'])
    expect(await (await request('preview', '报告.md', { offset })).json()).toMatchObject({
      code: 'INVALID_FILE_PAGE',
    })
  await writeFile(join(directory, '报告.md'), '第二版')
  for (const route of ['preview', 'file'])
    expect(await (await request(route, '报告.md', { revision: first.revision })).json()).toMatchObject({
      code: 'FILE_PREVIEW_CHANGED',
    })
  const current = (await (await request('preview', '报告.md')).json()) as WorkspacePreview
  expect(current.text).toBe('第二版')
  expect(await (await request('file', '报告.md', { revision: current.revision, download: '1' })).text()).toBe(
    '第二版',
  )
  await writeFile(join(directory, 'empty.txt'), '')
  await writeFile(join(directory, 'opaque.bin'), Buffer.from([0, 255, 1]))
  expect(await (await request('preview', 'empty.txt')).json()).toMatchObject({
    kind: 'text',
    text: '',
    size: 0,
  })
  expect(await (await request('preview', 'opaque.bin')).json()).toMatchObject({ kind: 'binary', size: 3 })
})

test('引用候选只列出将要使用的工作区，默认新建的独立目录保持空白', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-file-refs-'))
  const project = join(root, 'chosen')
  await mkdir(join(project, '参考 文本'), { recursive: true })
  await writeFile(join(project, '参考 文本', '验收 清单.md'), 'content')
  await mkdir(join(project, 'dist'))
  await writeFile(join(project, 'dist', '另一份清单'), '')
  const runtime = await createRuntime({
    directory: project,
    managedWorkspaceRoot: join(root, 'managed'),
    database: ':memory:',
    profile: 'scripted',
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const signal = new AbortController().signal
  const workspaceId = (await runtime.workspaces!.add(project)).id
  const sessionId = runtime.createSession()
  expect(await runtime.fileReferences({}, '', signal)).toEqual([])
  expect(await runtime.fileReferences({ sessionId }, '清单', signal)).toEqual([])
  expect(await runtime.fileReferences({ workspaceId }, '', signal)).toEqual([
    { path: '参考 文本', kind: 'directory' },
  ])
  const found = [{ path: '参考 文本/验收 清单.md', kind: 'file' }]
  expect(await runtime.fileReferences({ workspaceId }, '清单', signal)).toEqual(found)
  expect(
    await runtime.fileReferences({ sessionId: runtime.createSession(workspaceId) }, '参考 文本/验', signal),
  ).toEqual(found)
  await expect(
    runtime.fileReferences({ workspaceId: runtime.sessions.get(sessionId)!.workspaceId }, '', signal),
  ).rejects.toThrow()
})
