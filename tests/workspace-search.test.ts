import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { createWorkspaceTools } from '../packages/core/src/plugins/tools.ts'

test('按正则和 glob 跨目录检索，分页收齐匹配行和文件', async ({ onTestFinished }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lohu-search-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'src'))
  await writeFile(
    join(dir, 'src', 'app.ts'),
    Array.from({ length: 85 }, (_, i) => '入口 port_' + i).join('\r\n'),
  )
  await writeFile(join(dir, 'doc.md'), 'x'.repeat(300000) + 'PORT_99')
  await writeFile(join(dir, 'skip.txt'), 'port_900')
  const tools = createWorkspaceTools(dir)
  async function pages(name: string, args: Record<string, unknown>) {
    const all: string[] = []
    let cursor: string | undefined
    do {
      const page = await tools.execute({
        name,
        id: 'search',
        args: JSON.stringify({ path: '.', ...args, cursor }),
      })
      const lines = page.split('\n')
      cursor = lines.at(-1)?.match(/cursor="([^"]+)"/)?.[1]
      if (cursor) lines.pop()
      all.push(...lines)
    } while (cursor)
    return all
  }
  const lines = await pages('search_text', { query: 'port_\\d+', regex: true, glob: '*.{md,ts}' })
  expect(lines).toHaveLength(86)
  expect(new Set(lines).size).toBe(86)
  expect(lines).toContain('src/app.ts:85 入口 port_84')
  expect(lines.some((s) => s.startsWith('doc.md:1') && s.endsWith('PORT_99'))).toBe(true)
  for (let i = 0; i < 102; i++) await writeFile(join(dir, 'src', i + '.js'), '')
  expect((await pages('find_files', { pattern: 'src/*.js' })).length).toBe(102)
})
