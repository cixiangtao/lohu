import { test, expect } from 'vitest'
import { createCommandTools } from '../apps/server/src/command-tools.ts'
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
