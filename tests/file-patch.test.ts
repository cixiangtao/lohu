import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService } from '@lohu/core'
import { workArtifacts, type WorkPermissions } from '@lohu/protocol'
import { workTools } from '../packages/core/src/plugins/work.ts'
import { createWorkspaceTools } from '../packages/core/src/plugins/tools.ts'

const patch = (...lines: string[]) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n')
const call = (input: string) => ({ name: 'apply_patch', id: 'files', args: JSON.stringify({ input }) })

test('一份补丁更新源码、测试、说明，关联每个文件的修改记录', async ({ onTestFinished }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lohu-project-')))
  const names = ['app.ts', 'app.test.ts', 'README.md']
  for (const name of names) await writeFile(join(dir, name), 'a\r\noldPort\r\nz\r\n')
  await writeFile(join(dir, 'obsolete.txt'), 'retired')
  const input = patch(
    ...names.flatMap((name) => ['*** Update File: ' + name, '@@', '-oldPort', '+newPort']),
    '*** Delete File: obsolete.txt',
    '*** Add File: docs/config.md',
    '+newPort',
  )
  const model: ModelService = {
    async decide(messages) {
      return messages.at(-1)?.role === 'tool'
        ? { kind: 'answer', text: '改名完成' }
        : { kind: 'tools', text: '', calls: [call(input)] }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    directory: dir,
    database: ':memory:',
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  })
  const id = crypto.randomUUID()
  await runtime.createWork({ taskId: id, prompt: '重命名配置' }).done
  const runs = runtime.sessions.get(id)!.runs
  expect(runs[0].status).toBe('answer')
  const result = runs[0].events.find((e) => e.kind === 'result')
  expect(result?.changes?.map((c) => c.operation)).toEqual(['edit', 'edit', 'edit', 'delete', 'create'])
  expect(workArtifacts(runs)).toEqual([...names, 'docs/config.md'])
  for (const name of names) expect(await readFile(join(dir, name), 'utf8')).toBe('a\r\nnewPort\r\nz\r\n')
  await expect(readFile(join(dir, 'obsolete.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
})

test('补丁预检定位冲突、保护现有改动，遵守只读和最新读取策略', async ({ onTestFinished }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lohu-patch-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'app.ts'), 'one\ntwo\n')
  await writeFile(join(dir, 'test.ts'), 'user edit\n')
  let permissions: WorkPermissions = { access: 'ask', writableDirectories: [] }
  const tools = workTools(
    dir,
    createWorkspaceTools(dir),
    () => [],
    () => permissions,
  )
  const conflict = call(
    patch(
      '*** Add File: docs/new.md',
      '+ok',
      '*** Update File: app.ts',
      '@@',
      '-one',
      '+changed',
      '*** Update File: test.ts',
      '@@',
      '-old',
      '+new',
    ),
  )
  expect(tools.approval?.(conflict)).toMatchObject({
    kind: 'patch',
    files: [{ path: 'docs/new.md' }, { path: 'app.ts' }, { path: 'test.ts' }],
  })
  await expect(tools.execute(conflict)).rejects.toThrow(/test.ts/)
  for (const path of ['docs', 'docs/new.md'])
    await expect(readFile(join(dir, path))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(dir, 'app.ts'), 'utf8')).toBe('one\ntwo\n')
  const move = call(
    patch(
      '*** Update File: app.ts',
      '*** Move to: docs/app.ts',
      '@@ one',
      '-two',
      '+three',
      '*** End of File',
    ),
  )
  permissions = { ...permissions, sandbox: 'read-only' }
  await expect(tools.execute(move)).rejects.toThrow(/只读/)
  permissions = { ...permissions, sandbox: 'workspace', requireRead: true }
  await expect(tools.execute(move)).rejects.toThrow(/read_file/)
  const read = () => tools.execute({ id: 'r', name: 'read_file', args: '{"path":"app.ts"}' })
  await read()
  await writeFile(join(dir, 'app.ts'), 'one\ntwo\nextra\n')
  const insert = () =>
    tools.execute({
      id: 'i',
      name: 'edit_file',
      args: JSON.stringify({ path: 'app.ts', after_line: 1, new_text: 'inserted' }),
    })
  await expect(insert()).rejects.toThrow(/read_file/)
  await read()
  await insert()
  expect(await readFile(join(dir, 'app.ts'), 'utf8')).toBe('one\ninserted\ntwo\nextra\n')
  await read()
  await expect(tools.execute(move)).rejects.toThrow(/app.ts/)
  await tools.execute(
    call(
      patch(
        '*** Update File: app.ts',
        '*** Move to: docs/app.ts',
        '@@',
        '-extra',
        '+last',
        '*** End of File',
      ),
    ),
  )
  expect(await readFile(join(dir, 'docs/app.ts'), 'utf8')).toContain('last')
  await symlink(dir, join(dir, 'alias'))
  await expect(tools.execute(call(patch('*** Add File: alias/out.txt', '+bad')))).rejects.toThrow()
  await expect(readFile(join(dir, 'out.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
})
