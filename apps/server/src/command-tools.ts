import { spawn } from 'node:child_process'
import { realpath, readFile, rm } from 'node:fs/promises'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { objectOf } from '@lohu/plugin-mcp'
import type { ToolScope, ToolService } from '@lohu/core'
import { tool } from './tool-definition.ts'
import { commandInvocation } from './command-sandbox.ts'

const catalog = [
  tool('run_command', 'TOOL_RUN_COMMAND', { command: { type: 'string' }, background: { type: 'boolean' } }, [
    'command',
  ]),
  tool('list_jobs', 'TOOL_LIST_JOBS', {}),
  tool('job_output', 'TOOL_JOB_OUTPUT', { id: { type: 'string' } }),
  tool('stop_job', 'TOOL_STOP_JOB', { id: { type: 'string' } }),
]
interface Job {
  id: string
  owner: string
  command: string
  output: string
  log?: string
  logError?: Error
  settled?: boolean
  status: 'running' | 'exited' | 'failed' | 'stopped'
  exitCode: number | null
  stop: () => void
  done: Promise<void>
}

/** Keeps bounded command output and isolates process handles to the Work task that created them. */
export function createCommandTools() {
  const jobs = new Map<string, Job>()
  let logDirectory: string | undefined
  async function result(job: Job) {
    if (job.logError) throw job.logError
    return JSON.stringify({ ...state(job), output: job.log ? await readFile(job.log, 'utf8') : job.output })
  }
  const state = ({ id, command, status, exitCode }: Job) => ({ id, command, status, exitCode })
  function forScope({ directory, mode, sessionId, permissions, watchPermissions }: ToolScope): ToolService[] {
    if (mode !== 'work') return []
    return [
      {
        catalog,
        approval(call) {
          if (call.name === 'run_command' || call.name === 'stop_job') {
            const args = objectOf(JSON.parse(call.args))
            return {
              kind: 'command',
              command:
                call.name === 'run_command' && typeof args?.command === 'string'
                  ? args.command
                  : typeof args?.id === 'string'
                    ? 'Stop job ' + args.id
                    : call.name,
              directory,
            }
          }
        },
        async execute(call, signal) {
          if (!sessionId) throw new Error('No active Work task')
          signal?.throwIfAborted()
          const args = objectOf(JSON.parse(call.args))
          if (call.name === 'list_jobs')
            return JSON.stringify([...jobs.values()].filter((j) => j.owner === sessionId).map(state))
          if (call.name === 'job_output' || call.name === 'stop_job') {
            const job = typeof args?.id === 'string' ? jobs.get(args.id) : undefined
            if (!job || job.owner !== sessionId) throw new Error('Unknown job in this task')
            if (call.name === 'stop_job') {
              job.stop()
              await job.done
            }
            return result(job)
          }
          const command = args?.command
          if (
            call.name !== 'run_command' ||
            typeof command !== 'string' ||
            !command.trim() ||
            command.length > 8000 ||
            (args?.background !== undefined && typeof args.background !== 'boolean')
          )
            throw new Error('Invalid command')
          if ((await realpath(directory)) !== directory) throw new Error('Workspace directory unavailable')
          signal?.throwIfAborted()
          if (jobs.size >= 100) {
            const oldest = [...jobs.values()].find((j) => j.settled)
            if (!oldest) throw new Error('Too many running jobs')
            jobs.delete(oldest.id)
            if (oldest.log) await rm(oldest.log, { force: true })
          }
          const windows = process.platform === 'win32'
          const grant = permissions?.()
          const invocation = await commandInvocation(command, directory, grant)
          signal?.throwIfAborted()
          const changed = () => {
            const current = permissions?.()
            if (!current || !grant) return false
            if (current.sandbox === 'full' || grant.sandbox === 'read-only') return false
            return (
              grant.sandbox === 'full' ||
              current.sandbox === 'read-only' ||
              grant.writableDirectories.some((root) => !current.writableDirectories.includes(root))
            )
          }
          if (changed()) throw new Error('Task permissions changed before command dispatch')
          const child = spawn(invocation.file, invocation.args, {
            cwd: directory,
            shell: invocation.shell,
            detached: !windows,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let finish!: () => void
          const done = new Promise<void>((resolve) => {
            finish = resolve
          })
          const job: Job = {
            id: crypto.randomUUID(),
            owner: sessionId,
            command,
            output: '',
            status: 'running',
            exitCode: null,
            done,
            stop() {
              if (job.status !== 'running' || !child.pid) return
              job.status = 'stopped'
              try {
                if (windows)
                  spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on(
                    'error',
                    () => child.kill(),
                  )
                else process.kill(-child.pid, 'SIGKILL')
              } catch {
                child.kill('SIGKILL')
              }
            },
          }
          jobs.set(job.id, job)
          const unwatch = watchPermissions?.(() => {
            if (changed()) job.stop()
          })
          function append(text: string) {
            if (job.logError) return
            try {
              if (!job.log && job.output.length + text.length <= 32_000) {
                job.output += text
                return
              }
              if (!job.log) {
                logDirectory ??= mkdtempSync(join(tmpdir(), 'lohu-command-'))
                job.log = join(logDirectory, job.id)
                writeFileSync(job.log, job.output, { flag: 'wx', mode: 0o600 })
                job.output = ''
              }
              appendFileSync(job.log, text)
            } catch (error) {
              job.stop()
              job.logError = error instanceof Error ? error : new Error('Cannot save command output')
            }
          }
          child.stdout.setEncoding('utf8').on('data', append)
          child.stderr.setEncoding('utf8').on('data', append)
          child.on('error', (e) => {
            job.status = 'failed'
            append(e.message)
          })
          const timer = setTimeout(job.stop, 30 * 60_000)
          signal?.addEventListener('abort', job.stop, { once: true })
          child.once('close', (code) => {
            unwatch?.()
            job.exitCode = code
            if (job.status === 'running') job.status = code === 0 ? 'exited' : 'failed'
            signal?.removeEventListener('abort', job.stop)
            clearTimeout(timer)
            job.settled = true
            finish()
          })
          if (args?.background !== true) await job.done
          return result(job)
        },
      },
    ]
  }
  return {
    forScope,
    async close() {
      for (const job of jobs.values()) job.stop()
      await Promise.all([...jobs.values()].map((j) => j.done))
      if (logDirectory) await rm(logDirectory, { recursive: true, force: true })
    },
  }
}
