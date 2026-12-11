import { test, expect } from 'vitest'
import { createCommandTools } from '../apps/server/src/command-tools.ts'
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FileSandbox } from '@lohu/protocol'
test('Work commands return test exit status and separate background jobs by task', async () => {
  const commands = createCommandTools()
  const scoped = (sessionId: string) =>
    commands.forScope({ directory: process.cwd(), mode: 'work', sessionId })[0]!
  const invoke = (name: string, args: Record<string, unknown>, owner = 'a') =>
    scoped(owner)
      .execute({ id: 'test', name, args: JSON.stringify(args) })
      .then((value) => JSON.parse(value))
  try {
    expect(commands.forScope({ directory: '.', mode: 'chat' })).toEqual([])
    expect(scoped('a').approval?.({ id: '1', name: 'run_command', args: '{"command":"pwd"}' })).toMatchObject(
      { kind: 'command', command: 'pwd' },
    )
    expect(
      await invoke('run_command', { command: 'node -e "console.log(42);process.exit(3)"' }),
    ).toMatchObject({ exitCode: 3, output: '42\n' })
    const bg = await invoke('run_command', {
      command: 'node -e "setTimeout(()=>{},60000)"',
      background: true,
    })
    await expect(invoke('job_output', { id: bg.id }, 'b')).rejects.toThrow()
    expect(await invoke('list_jobs', {})).toHaveLength(2)
    expect(await invoke('stop_job', { id: bg.id })).toMatchObject({ status: 'stopped' })
  } finally {
    await commands.close()
  }
})

test.skipIf(!['darwin', 'linux'].includes(process.platform))(
  '命令按任务沙箱限制实际写入范围',
  async ({ onTestFinished }) => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'lohu-sandbox-')))
    const directory = join(base, 'workspace')
    const extra = join(base, 'extra')
    await Promise.all([mkdir(directory), mkdir(extra)])
    onTestFinished(() => rm(base, { recursive: true, force: true }))
    const commands = createCommandTools()
    onTestFinished(() => commands.close())
    const run = async (sandbox: FileSandbox, target: string) => {
      const service = commands.forScope({
        directory,
        mode: 'work',
        sessionId: sandbox,
        permissions: () => ({ access: 'full', sandbox, writableDirectories: [extra] }),
      })[0]
      const result = await service.execute({
        id: 'write',
        name: 'run_command',
        args: JSON.stringify({ command: 'printf saved > "' + target + '"' }),
      })
      return JSON.parse(result).exitCode
    }
    const file = join(directory, 'local')
    const external = join(base, 'outside')
    if (process.platform === 'linux') {
      // A restricted CI or a host without bwrap must fail closed.
      const supported = await run('workspace', file).catch(() => -1)
      if (supported !== 0) {
        expect(await run('workspace', external).catch(() => -1)).not.toBe(0)
        await expect(readFile(external)).rejects.toThrow()
        return
      }
    }
    expect(await run('read-only', file)).not.toBe(0)
    expect(await run('workspace', file)).toBe(0)
    expect(await run('workspace', join(extra, 'allowed'))).toBe(0)
    expect(await run('workspace', external)).not.toBe(0)
    await expect(readFile(external)).rejects.toThrow()
    expect(await run('full', external)).toBe(0)
    expect(await readFile(external, 'utf8')).toBe('saved')
  },
)
