import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, type ModelService, type ToolImage, type ToolProvider } from '@lohu/core'
import { webServer } from '@lohu/server'
import { createCommandTools } from '../apps/server/src/command-tools.ts'
import { prepareContext } from '../packages/core/src/plugins/context.ts'
import { expect, test } from 'vitest'

test('长命令日志和原图在压缩重启后可按引用回读，运行记录不携带大载荷', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-output-'))
  const location = join(directory, 'trace.log')
  const marker = '核对序号 T-593'
  const text = '记录🙂'.repeat(8000) + marker + 'a'.repeat(35000)
  const picture: ToolImage = {
    mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOcD+1sAAAAASUVORK5CYII=',
  }
  await writeFile(location, text)
  const metadata = JSON.stringify({ name: 'capture.png', image: picture.mimeType })
  let captures = 0
  let restored = false
  let imageRef = ''
  let firstRun = ''
  const call = (id: string, name: string, args: Record<string, unknown>) => ({
    id,
    name,
    args: JSON.stringify(args),
  })
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      if (!restored) {
        if (last.role === 'tool') {
          expect(last.images).toEqual([picture])
          expect(last.text).toBe(metadata)
          return { kind: 'answer', text: '已记录' }
        }
        return {
          kind: 'tools',
          text: '',
          calls: [call('log', 'run_command', { command: 'cat trace.log' }), call('shot', 'snapshot', {})],
        }
      }
      if (last.role !== 'tool') {
        expect(JSON.stringify(messages)).not.toContain(picture.data)
        return { kind: 'tools', text: '', calls: [call('find', 'search_history', { query: marker })] }
      }
      if (last.id === 'find') {
        const hit = JSON.parse(last.text).hits.find((h: { call_id: string }) => h.call_id === 'log')
        expect(hit.excerpt).toContain(marker)
        return {
          kind: 'tools',
          text: '',
          calls: [
            call('page', 'read_history', {
              run_id: hit.run_id,
              ref: hit.ref,
              offset: hit.offset,
              length: 180,
            }),
          ],
        }
      }
      if (last.id === 'page') {
        expect(JSON.parse(last.text).text).toContain(marker)
        return {
          kind: 'tools',
          text: '',
          calls: [call('picture', 'read_history', { run_id: firstRun, ref: imageRef, image: 1 })],
        }
      }
      expect(last.images).toEqual([picture])
      return { kind: 'answer', text: '已核对日志和原图' }
    },
  }
  const open = () =>
    createRuntime({
      profile: 'model',
      database: join(directory, 'session.db'),
      directory,
      plugins: {
        model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
        toolProvider: {
          provide: ['toolProvider'],
          apply(ctx) {
            const commands = createCommandTools()
            ctx.effect(() => () => commands.close())
            ctx.provide('toolProvider', {
              forScope: (scope) => [
                ...commands.forScope(scope),
                {
                  readOnly: true,
                  catalog: [{ name: 'snapshot', description: 'Test image', parameters: {} }],
                  async execute(_call, _signal, _change, images) {
                    captures++
                    images?.([picture])
                    return metadata
                  },
                },
              ],
            } satisfies ToolProvider)
          },
        },
      },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const id = crypto.randomUUID()
  const job = runtime.createWork({ taskId: id, prompt: '保存日志和截图' })
  await job.done
  firstRun = job.id
  const original = runtime.sessions.get(id)!.runs[0]
  expect(original.status).toBe('answer')
  const ref = original.events.find((e) => e.kind === 'result' && e.id === 'log')
  const shot = original.events.find((e) => e.kind === 'result' && e.id === 'shot')
  if (ref?.kind !== 'result' || !ref.output || shot?.kind !== 'result' || !shot.output)
    throw new Error('Missing output references')
  imageRef = shot.output.id
  expect(shot.text).toBe(metadata)
  const replay = prepareContext(model, {
    tools: [],
    prompt: 'check',
    history: [{ role: 'tool', id: shot.id, text: shot.text, output: shot.output }],
  })
  expect(replay.messages[0].text).toContain(imageRef)
  expect(JSON.stringify(original)).not.toContain(marker)
  expect(JSON.stringify(original)).not.toContain(picture.data)
  expect((await runtime.compact(id)).status).toBe('compacted')
  await runtime.close()
  restored = true
  runtime = await open()
  await runtime.start(id, '核对之前的记录').done
  expect(runtime.sessions.get(id)!.runs.at(-1)?.events.at(-1)).toMatchObject({
    kind: 'answer',
    text: '已核对日志和原图',
  })
  expect(captures).toBe(1)
  const server = webServer(runtime, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/api/sessions/' +
      id +
      '/runs/' +
      firstRun +
      '/outputs/'
    expect(JSON.parse(await (await fetch(url + ref.output.id)).text()).output).toBe(
      await readFile(location, 'utf8'),
    )
    const image = await fetch(url + imageRef + '?image=1')
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await image.arrayBuffer()).toString('base64')).toBe(picture.data)
    expect((await fetch(url.replace(id, crypto.randomUUID()) + ref.output.id)).status).toBe(404)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
