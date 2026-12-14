import { LocalizedError, messageText, type SkillSummary } from '@lohu/protocol'
import { constants } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { SkillContext, SkillProvider, ToolScope } from '@lohu/core'
import type { Context } from 'cordis'
import { parse } from 'yaml'

const frontmatterLimit = 16 * 1024
const skillFileLimit = 64 * 1024
const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m
const skillName = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u
const fileName = 'SKILL.md'

interface Skill {
  name: string
  description: string
  directory: string
}

function within(directory: string, path: string) {
  const local = relative(directory, path)
  return local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local)
}

async function skillFile(directory: string, path: string, metadataOnly = false) {
  const absolute = await realpath(resolve(directory, path))
  if (!within(directory, absolute)) throw new LocalizedError({ code: 'SKILL_OUTSIDE_DIRECTORY' })
  const file = await open(absolute, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new LocalizedError({ code: 'SKILL_TEXT_REQUIRED' })
    if (metadataOnly) {
      const buffer = Buffer.alloc(frontmatterLimit)
      const { bytesRead } = await file.read(buffer)
      return buffer
        .subarray(0, bytesRead)
        .toString('utf8')
        .replace(/^\uFEFF/, '')
    }
    if (info.size > skillFileLimit) throw new LocalizedError({ code: 'SKILL_FILE_TOO_LARGE' })
    const buffer = await file.readFile()
    if (buffer.length > skillFileLimit) throw new LocalizedError({ code: 'SKILL_FILE_TOO_LARGE' })
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    if (text.includes('\0')) throw new LocalizedError({ code: 'SKILL_UTF8_REQUIRED' })
    return text
  } finally {
    await file.close()
  }
}

function validPortableMetadata(fields: Record<string, unknown>) {
  const { license, compatibility, metadata, 'allowed-tools': allowedTools } = fields
  return (
    (license === undefined || typeof license === 'string') &&
    (allowedTools === undefined || typeof allowedTools === 'string') &&
    (compatibility === undefined ||
      (typeof compatibility === 'string' &&
        compatibility.trim().length > 0 &&
        compatibility.length <= 500)) &&
    (metadata === undefined ||
      (metadata !== null &&
        typeof metadata === 'object' &&
        !Array.isArray(metadata) &&
        Object.values(metadata).every((value) => typeof value === 'string')))
  )
}

async function readMetadata(directory: string, name: string, portable: boolean): Promise<Skill | undefined> {
  try {
    if (!skillName.test(name) || name.length > 64 || name !== name.toLowerCase()) return
    const header = frontmatter.exec(await skillFile(directory, fileName, true))
    if (!header || header.index !== 0) return
    const value: unknown = parse(header[1], { maxAliasCount: 0, logLevel: 'silent' })
    if (!value || typeof value !== 'object' || !('name' in value) || value.name !== name) return
    if (portable && !validPortableMetadata(value)) return
    if (!('description' in value) || typeof value.description !== 'string') return
    const description = value.description.trim()
    if (description && (portable ? value.description : description).length <= 1024)
      return { name, description, directory }
  } catch {
    // A missing or invalid SKILL.md does not prevent discovery of other skills.
  }
}

async function discover(
  path: string,
  { allowedRoot, portable = false }: { allowedRoot?: string; portable?: boolean } = {},
) {
  const root = await realpath(path).catch(() => undefined)
  if (!root || (allowedRoot && !within(allowedRoot, root))) return []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const skills: Skill[] = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const directory = await realpath(join(root, entry.name)).catch(() => undefined)
    if (
      !directory ||
      (allowedRoot && !within(allowedRoot, directory)) ||
      !(await stat(directory).catch(() => undefined))?.isDirectory()
    )
      continue
    const skill = await readMetadata(directory, entry.name, portable)
    if (skill) skills.push(skill)
  }
  return skills
}

async function readSkill(skill: Skill, path = fileName) {
  if (!path || isAbsolute(path)) throw new LocalizedError({ code: 'SKILL_RELATIVE_PATH_REQUIRED' })
  const directory = await realpath(skill.directory).catch(() => undefined)
  if (directory !== skill.directory) throw new LocalizedError({ code: 'SKILL_DIRECTORY_MOVED' })
  return skillFile(directory, path)
}

async function prepare(
  skills: Map<string, Skill>,
  prompt: string,
  disabled: () => ReadonlySet<string>,
  enabled: (name: string) => boolean,
): Promise<SkillContext | undefined> {
  const requested = /^\s*\$([^\s]+)/u.exec(prompt)?.[1]
  if (requested && disabled().has(requested))
    throw new LocalizedError({ code: 'SKILL_DISABLED', params: { name: requested } })
  if (!skills.size) return
  const selected = requested ? skills.get(requested) : undefined
  const catalog = Array.from(skills.values(), ({ name, description }) => ({ name, description }))
  const instructions = [
    '以下 JSON 是当前工作区可用的 Agent Skills。用名称和描述判断是否匹配任务。',
    '匹配时先使用 read_skill 读取 SKILL.md，再遵循与用户任务相关的流程。描述仅用于匹配。引用的相对路径以该 Skill 目录为准，可使用 read_skill 继续读取。',
    JSON.stringify(catalog),
  ]
  if (selected) {
    instructions.push(
      '用户为本轮明确选择了 ' + selected.name + '。以下为该 Skill 的流程指令：',
      await readSkill(selected),
    )
  }
  return {
    instructions: instructions.join('\n\n'),
    selected: selected?.name,
    tools: {
      readOnly: true,
      catalog: [
        {
          name: 'read_skill',
          description: messageText({ code: 'TOOL_READ_SKILL' }),
          descriptionMessage: { code: 'TOOL_READ_SKILL' },
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string', enum: Array.from(skills.keys()) },
              path: { type: 'string', description: '相对 Skill 目录的路径。省略时读取 SKILL.md。' },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
      ],
      async execute(call, signal) {
        signal?.throwIfAborted()
        const args: unknown = JSON.parse(call.args)
        if (!args || typeof args !== 'object' || !('name' in args) || typeof args.name !== 'string')
          throw new LocalizedError({ code: 'SKILL_NAME_REQUIRED' })
        const skill = skills.get(args.name)
        if (!skill || !enabled(skill.name)) throw new LocalizedError({ code: 'SKILL_NOT_FOUND' })
        if (disabled().has(skill.name))
          throw new LocalizedError({ code: 'SKILL_DISABLED', params: { name: skill.name } })
        const path = 'path' in args ? args.path : undefined
        if (path !== undefined && typeof path !== 'string')
          throw new LocalizedError({ code: 'SKILL_PATH_INVALID' })
        const text = await readSkill(skill, path)
        signal?.throwIfAborted()
        return text
      },
    },
  }
}

/** Directory of skills supplied by a registered Agent Plugins package. */
export interface SkillRoot {
  plugin: string
  directory: string
  allowedRoot: string
}

/** Shares skill discovery between settings and model context construction. Later user directories take precedence. */
export function createSkillCatalog(
  directories: string | readonly string[],
  disabled: (scope: ToolScope) => ReadonlySet<string> = () => new Set(),
  external: () => readonly SkillRoot[] = () => [],
) {
  const userDirectories = typeof directories === 'string' ? [directories] : directories
  async function entries(scope: ToolScope) {
    const [global, project, plugins] = await Promise.all([
      Promise.all(userDirectories.map((directory) => discover(directory))),
      discover(join(scope.directory, '.agents', 'skills'), { allowedRoot: scope.directory }),
      Promise.all(
        external().map(async ({ plugin, directory, allowedRoot }) =>
          (await discover(directory, { allowedRoot, portable: true })).map((skill) => ({
            ...skill,
            source: 'plugin' as const,
            plugin,
          })),
        ),
      ),
    ])
    const userSkills = new Map(global.flat().map((skill) => [skill.name, skill]))
    return [
      ...plugins.flat(),
      ...Array.from(userSkills.values(), (skill) => ({ ...skill, source: 'global' as const })),
      ...project.map((skill) => ({ ...skill, source: 'workspace' as const })),
    ]
  }
  const effective = (skills: Awaited<ReturnType<typeof entries>>) =>
    new Map(skills.map((skill) => [skill.name, skill]))

  const provider: SkillProvider = {
    async forScope(scope, prompt) {
      const available = effective(await entries(scope))
      const ignored = disabled(scope)
      for (const name of ignored) available.delete(name)
      return prepare(
        available,
        prompt,
        () => disabled(scope),
        (name) => {
          const skill = available.get(name)
          return (
            skill?.source !== 'plugin' ||
            external().some(
              ({ plugin, allowedRoot }) => plugin === skill.plugin && within(allowedRoot, skill.directory),
            )
          )
        },
      )
    },
  }
  return {
    provider,
    async list(scope: ToolScope): Promise<SkillSummary[]> {
      const skills = await entries(scope)
      const ignored = disabled(scope)
      const selected = effective(skills)
      return skills
        .map((skill) => ({
          name: skill.name,
          description: skill.description,
          source: skill.source,
          plugin: 'plugin' in skill ? skill.plugin : undefined,
          enabled: selected.get(skill.name) === skill && !ignored.has(skill.name),
          shadowed: selected.get(skill.name) !== skill ? (true as const) : undefined,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },
  }
}

/** Loads Agent Skills with workspace entries taking precedence. */
export function skillsPlugin(config: string | ReturnType<typeof createSkillCatalog>) {
  return {
    name: 'skills',
    provide: ['skillProvider'],
    apply(ctx: Context) {
      ctx.provide(
        'skillProvider',
        (typeof config === 'string' ? createSkillCatalog(config) : config).provider,
      )
    },
  }
}
