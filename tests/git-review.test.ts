import { execFile } from 'node:child_process'
import { once, EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createRuntime, type ModelService } from '@lohu/core'
import { expect, test } from 'vitest'
import { captureWorktree, reviewWorktree } from '../packages/core/src/plugins/git-review.ts'

test('整轮比较跨暂停重启涵盖命令和外部改动，并排除原有改动与同仓库其他目录', async ({ onTestFinished }) => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'lohu-git-review-')))
  const directory = join(parent, 'project', 'src')
  await mkdir(directory, { recursive: true })
  const git = (...args: string[]) => promisify(execFile)('git', ['-C', join(parent, 'project'), ...args])
  await git('init', '-q')
  for (const name of ['staged.txt', 'untouched.txt', 'remove.txt'])
    await writeFile(join(directory, name), 'original\n')
  await git('add', 'src')
  await git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'base',
  )
  await writeFile(join(directory, 'staged.txt'), 'staged\n')
  await git('add', 'src/staged.txt')
  await writeFile(join(directory, 'staged.txt'), 'user draft\n')
  await writeFile(join(directory, 'untouched.txt'), 'unrelated draft\n')
  const indexFile = join(parent, 'project', '.git', 'index')
  const index = await readFile(indexFile)
  const gate = new EventEmitter()
  let paused = false
  const model: ModelService = {
    async decide() {
      if (!paused) {
        gate.emit('started')
        await once(gate, 'edited')
        paused = true
        throw Object.assign(new Error('offline'), { status: 503 })
      }
      await writeFile(join(directory, 'report.pdf'), Buffer.from([0, 128, 255]))
      await rm(join(directory, 'remove.txt'))
      return { kind: 'answer', text: 'done' }
    },
  }
  const open = () =>
    createRuntime({
      directory,
      database: join(parent, 'state.db'),
      profile: 'model',
      plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(parent, { recursive: true, force: true })
  })
  const session = crypto.randomUUID()
  const started = once(gate, 'started')
  const task = runtime.createWork({ taskId: session, prompt: '生成交付' })
  await started
  await writeFile(join(directory, 'staged.txt'), 'final\n')
  await writeFile(join(parent, 'project', 'outside.txt'), 'not in selected workspace')
  gate.emit('edited')
  await task.done
  const state = runtime.sessions.get(session)!
  expect(state.runs[0].status).toBe('paused')
  await runtime.close()
  runtime = await open()
  await runtime.resumeWork(session, task.id, state.cursor).done
  const result = runtime.sessions
    .get(session)!
    .runs[0].events.findLast((e) => e.kind === 'workspace-changes')!
  expect(result.unavailable).toBeUndefined()
  expect(result.changes.map((f) => [f.path, f.status])).toEqual([
    ['remove.txt', 'deleted'],
    ['report.pdf', 'added'],
    ['staged.txt', 'modified'],
  ])
  expect(result.changes[0].patch).toContain('-original')
  expect(result.changes[1].patch).toBeUndefined()
  expect(result.changes[2]).toMatchObject({
    preexisting: true,
    patch: expect.stringContaining('-user draft\n+final'),
  })
  expect(result.changes[2].patch).not.toContain('original')
  expect(await readFile(indexFile)).toEqual(index)
})

test('子模块的提交切换和轮前已有的本地编辑显示为修改', async ({ onTestFinished }) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-gitlink-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const nested = join(root, 'module')
  await mkdir(nested)
  const git = (directory: string, ...args: string[]) =>
    promisify(execFile)('git', [
      '-C',
      directory,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ])
  await Promise.all([git(root, 'init', '-q'), git(nested, 'init', '-q')])
  const file = join(nested, 'note.txt')
  await writeFile(file, 'one')
  await git(nested, 'add', '.')
  await git(nested, 'commit', '-qm', 'first')
  await git(root, 'add', 'module')
  await git(root, 'commit', '-qm', 'register')
  const clean = await captureWorktree(root)
  await writeFile(file, 'two')
  await git(nested, 'commit', '-qam', 'second')
  expect((await reviewWorktree(root, clean))?.changes).toEqual([
    expect.objectContaining({
      path: 'module',
      status: 'modified',
      preexisting: false,
      patch: expect.stringContaining('Subproject commit'),
    }),
  ])
  await writeFile(file, 'work in progress')
  const dirty = await captureWorktree(root)
  await writeFile(file, 'finished')
  expect((await reviewWorktree(root, dirty))?.changes).toEqual([
    expect.objectContaining({
      path: 'module',
      status: 'modified',
      preexisting: true,
      patch: expect.stringContaining('-dirty-'),
    }),
  ])
})
