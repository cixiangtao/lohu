import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, estimateContextByBytes, type ModelService } from '@lohu/core'
import { createProjectContext } from '../packages/core/src/plugins/project-context.ts'
import { expect, test, vi } from 'vitest'

test('Work 在首次写子目录之前读取适用指令，重启及预览采用磁盘上的新版', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-project-guidance-'))
  const ws = join(root, 'project')
  const user = join(root, 'user.md')
  const nested = join(ws, 'src', 'AGENTS.md')
  await mkdir(join(ws, 'src'), { recursive: true })
  await mkdir(join(ws, 'other'))
  await Promise.all([
    writeFile(user, 'USER_RULE'),
    writeFile(join(ws, 'AGENTS.md'), 'ROOT_RULE'),
    writeFile(nested, 'NESTED_V1'),
    writeFile(join(ws, 'other', 'AGENTS.md'), 'UNRELATED_RULE'),
    writeFile(join(root, 'AGENTS.md'), 'OUTSIDE_RULE'),
  ])
  const id = crypto.randomUUID()
  let recovering = false
  let preview = ''
  const model: ModelService = {
    analyzeContext(input) {
      if (input.tools.length) preview = input.taskInstructions ?? ''
      return estimateContextByBytes(input)
    },
    async decide(messages, _tools, _signal, instructions = '') {
      expect(instructions.indexOf('USER_RULE')).toBeGreaterThanOrEqual(0)
      expect(instructions.indexOf('ROOT_RULE')).toBeGreaterThan(instructions.indexOf('USER_RULE'))
      expect(instructions).not.toMatch(/UNRELATED_RULE|OUTSIDE_RULE/)
      expect(instructions).toContain('Asia/Shanghai')
      const last = messages.at(-1)!
      const create = (content: string, key: string) => ({
        kind: 'tools' as const,
        text: '',
        calls: [
          { name: 'create_document', id: key, args: JSON.stringify({ path: 'src/report.txt', content }) },
        ],
      })
      if (recovering) {
        expect(instructions).toContain('NESTED_V2')
        expect(instructions).not.toContain('NESTED_V1')
        return { kind: 'answer', text: '已按新版核对' }
      }
      if (last.role !== 'tool') {
        expect(instructions).not.toContain('NESTED_V1')
        return create('wrong', 'first')
      }
      if (last.id === 'first') {
        expect(last.failed).toBe(true)
        await expect(readFile(join(ws, 'src', 'report.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
        expect(instructions).toContain('NESTED_V1')
        return create('correct', 'retry')
      }
      expect(last.failed).toBe(false)
      throw Object.assign(new Error('temporary'), { status: 503 })
    },
  }
  const open = () =>
    createRuntime({
      directory: ws,
      database: join(root, 'session.sqlite'),
      profile: 'model',
      projectContext: { userFiles: [user], includeTime: true, timeZone: 'Asia/Shanghai' },
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply: (ctx) =>
            ctx.provide('modelProvider', { current: () => ({ name: 'fixture', service: model }) }),
        },
      },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const job = runtime.createWork({ taskId: id, prompt: '写报告' })
  await job.done
  expect(runtime.sessions.get(id)!.runs[0].status).toBe('paused')
  expect(await readFile(join(ws, 'src', 'report.txt'), 'utf8')).toBe('correct')
  await runtime.close()
  await writeFile(nested, 'NESTED_V2')
  runtime = await open()
  recovering = true
  await runtime.analyzeContext({ mode: 'work', sessionId: id, model: 'fixture', prompt: '继续' })
  expect(preview).toContain('NESTED_V2')
  await runtime.resumeWork(id, job.id, runtime.sessions.get(id)!.cursor).done
  expect(runtime.sessions.get(id)!.runs[0].events.at(-1)).toMatchObject({
    kind: 'answer',
    text: '已按新版核对',
  })
  await rm(nested)
  await runtime.analyzeContext({ mode: 'work', sessionId: id, model: 'fixture', prompt: '' })
  expect(preview).not.toContain('NESTED_V2')
})

test('嵌套指令限于真实项目目录，环境信息由主机显式启用', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-project-scope-'))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await writeFile(join(root, 'AGENTS.md'), 'PRIVATE_EXTERNAL_RULE')
  await symlink(root, join(workspace, 'linked'), 'dir')
  vi.stubEnv('TMUX', '/ignored/socket,1,0')
  vi.stubEnv('TMUX_PANE', '%42')
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  const project = createProjectContext(workspace, [])
  const tool = project.wrap({ catalog: [], execute: async () => 'done' })
  await tool.execute({ name: 'read_file', args: JSON.stringify({ path: 'linked/a' }), id: 'read' })
  expect(await project.read()).toBeUndefined()
  const environment = createProjectContext(workspace, [], { includeTmux: true })
  expect(await environment.read()).toBe('tmux pane: %42')
  vi.stubEnv('TMUX_PANE', 'malformed pane')
  expect(await environment.read()).toBeUndefined()
})
