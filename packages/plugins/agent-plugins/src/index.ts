import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { objectOf, type McpServer } from '@lohu/plugin-mcp'
import type { SkillRoot } from '@lohu/plugin-skills'
import { LocalizedError, type MessageReference } from '@lohu/protocol'

const schema = 'https://agent-plugins.org/schemas/1.0.0/'
const packageName = /^(?=.{1,64}$)(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/
const maxConfigBytes = 128 * 1024
const metadata = ['version', 'description', 'homepage', 'repository', 'license'] as const
const manifestFields = ['$schema', 'name', ...metadata, 'author', 'keywords', 'extensions']

/** A validated package mounted into Lohu's existing Skill and MCP loaders. */
export interface AgentPluginPackage {
  name: string
  directory: string
  description?: string
  version?: string
  skills?: SkillRoot
  servers: McpServer[]
  issues: MessageReference[]
}

function contains(root: string, absolute: string) {
  const path = relative(root, absolute)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

async function containedPath(root: string, path: string, kind: 'file' | 'directory') {
  const absolute = await realpath(resolve(root, path))
  if (!contains(root, absolute)) throw new Error('Path outside component root')
  const info = await stat(absolute)
  if (!(kind === 'directory' ? info.isDirectory() : info.isFile()))
    throw new Error('Incorrect component path type')
  return absolute
}

async function exists(path: string) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

async function jsonObject(root: string, filename: string) {
  const absolute = await containedPath(root, filename, 'file')
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxConfigBytes) throw new Error('Invalid package JSON file')
    const buffer = Buffer.alloc(maxConfigBytes + 1)
    const { bytesRead } = await file.read(buffer)
    if (bytesRead > maxConfigBytes) throw new Error('Package JSON file exceeds its size limit')
    const value = objectOf(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead))),
    )
    if (!value) throw new Error('Package JSON must be an object')
    return value
  } finally {
    await file.close()
  }
}

function manifestFrom(value: Record<string, unknown>) {
  if (typeof value.$schema !== 'string' || !value.$schema)
    throw new LocalizedError({ code: 'AGENT_PLUGIN_MANIFEST_INVALID' })
  if (value.$schema !== schema + 'plugin.schema.json')
    throw new LocalizedError({ code: 'AGENT_PLUGIN_UNSUPPORTED_SCHEMA' })
  const { name, author, keywords, extensions, version, description } = value
  const details = objectOf(author)
  if (
    typeof name !== 'string' ||
    !packageName.test(name) ||
    metadata.some((key) => value[key] !== undefined && typeof value[key] !== 'string') ||
    (keywords !== undefined &&
      (!Array.isArray(keywords) || !keywords.every((word) => typeof word === 'string'))) ||
    (author !== undefined &&
      (!details ||
        Object.entries(details).some(
          ([key, entry]) => !['name', 'email', 'url'].includes(key) || typeof entry !== 'string',
        )))
  )
    throw new LocalizedError({ code: 'AGENT_PLUGIN_MANIFEST_INVALID' })
  const issues: MessageReference[] = Object.keys(value)
    .filter((key) => !manifestFields.includes(key))
    .map((field) => ({ code: 'AGENT_PLUGIN_FIELD_IGNORED', params: { field } }))
  if (extensions !== undefined && !objectOf(extensions))
    issues.push({ code: 'AGENT_PLUGIN_FIELD_IGNORED', params: { field: 'extensions' } })
  return {
    name,
    version: typeof version === 'string' ? version : undefined,
    description: typeof description === 'string' ? description : undefined,
    issues,
  }
}

function stringMap(input: unknown) {
  if (input === undefined) return {} as Record<string, string>
  const result = objectOf(input)
  if (!result || !Object.values(result).every((value) => typeof value === 'string'))
    throw new Error('Expected string map')
  return result as Record<string, string>
}

function checkFields(entry: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(entry).some((key) => !allowed.includes(key)))
    throw new Error('Unsupported MCP server field')
}

function loopback(host: string) {
  return (
    host === 'localhost' ||
    host === '[::1]' ||
    /^127\.(?:\d+\.){2}\d+$/.test(host) ||
    /^\[::ffff:7f[\da-f]{2}:[\da-f]+\]$/i.test(host)
  )
}

function httpTransport(entry: Record<string, unknown>) {
  checkFields(entry, ['type', 'url', 'headers'])
  const url = typeof entry.url === 'string' ? URL.parse(entry.url) : null
  if (
    !url ||
    url.username ||
    url.password ||
    url.hash ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname)))
  )
    throw new Error('Invalid MCP URL')
  const headers = stringMap(entry.headers)
  const checked = new Headers()
  for (const [name, value] of Object.entries(headers)) {
    if (checked.has(name)) throw new Error('Duplicate MCP header')
    checked.set(name, value)
  }
  // These values come from protocol negotiation and the server-issued session.
  checked.delete('mcp-protocol-version')
  checked.delete('mcp-session-id')
  return { url, headers: Object.fromEntries(checked) }
}

async function stdioServer(
  entry: Record<string, unknown>,
  root: string,
  data: string,
  server: Omit<McpServer, 'transport'>,
) {
  checkFields(entry, ['type', 'command', 'args', 'env', 'cwd'])
  const { command, args = [], cwd = './' } = entry
  if (
    typeof command !== 'string' ||
    !command ||
    /\0/.test(command) ||
    (!command.startsWith('./') && /[\s/\\]/.test(command))
  )
    throw new Error('Invalid MCP executable')
  if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === 'string'))
    throw new Error('Invalid MCP argument list')
  if (typeof cwd !== 'string' || !/^(?:\.\/|\$\{PLUGIN_(?:ROOT|DATA)\}(?:\/|$))/.test(cwd))
    throw new Error('Invalid MCP working directory')
  const vars = { PLUGIN_ROOT: root, PLUGIN_DATA: data }
  const expand = (value: string) =>
    value.replace(/\$\{(PLUGIN_ROOT|PLUGIN_DATA)\}/g, (_, key: keyof typeof vars) => vars[key])
  const env = stringMap(entry.env)
  if (
    Object.keys(env).some((key) =>
      Object.hasOwn(vars, process.platform === 'win32' ? key.toUpperCase() : key),
    )
  )
    throw new Error('Reserved MCP environment variable')
  const workingRoot = /^\$\{PLUGIN_DATA\}(?:\/|$)/.test(cwd) ? data : root
  const cwdPath = await containedPath(workingRoot, expand(cwd), 'directory')
  const bundled = command.startsWith('./')
  const executable = bundled ? await containedPath(root, command, 'file') : command
  return {
    ...server,
    transport: {
      command: executable,
      args: args.map(expand),
      cwd: cwdPath,
      env: {
        ...Object.fromEntries(Object.entries(env).map(([key, value]) => [key, expand(value)])),
        ...vars,
      },
    },
    async validateLaunch() {
      if ((await realpath(root)) !== root || (await realpath(workingRoot)) !== workingRoot)
        throw new Error('Package path changed')
      if ((await containedPath(workingRoot, cwdPath, 'directory')) !== cwdPath)
        throw new Error('Working directory changed')
      if (bundled && (await containedPath(root, executable, 'file')) !== executable)
        throw new Error('Executable path changed')
    },
  } satisfies McpServer
}

async function mcpServers(
  root: string,
  data: string,
  name: string,
  issues: MessageReference[],
): Promise<McpServer[]> {
  let entries: Record<string, unknown>
  try {
    if (!(await exists(join(root, 'mcp.json')))) return []
    const value = await jsonObject(root, 'mcp.json')
    const configured = objectOf(value.mcpServers)
    if (
      value.$schema !== schema + 'mcp.schema.json' ||
      !configured ||
      Object.keys(value).some((key) => key !== '$schema' && key !== 'mcpServers')
    )
      throw new Error('Invalid portable MCP configuration')
    entries = configured
  } catch {
    issues.push({ code: 'AGENT_PLUGIN_MCP_INVALID' })
    return []
  }
  const servers: McpServer[] = []
  for (const [key, input] of Object.entries(entries)) {
    try {
      const entry = objectOf(input)
      if (!entry || !key || Array.from(key).some((character) => character < ' '))
        throw new Error('Invalid MCP server')
      const base = { name: `${name}/${key}`, source: name, description: '', modes: ['work'] as const }
      if (entry.type === 'stdio') {
        servers.push(await stdioServer(entry, root, data, base))
      } else if (entry.type === 'streamable-http' || entry.type === 'sse') {
        const transport = httpTransport(entry)
        if (entry.type === 'sse') issues.push({ code: 'AGENT_PLUGIN_MCP_UNSUPPORTED', params: { name: key } })
        else servers.push({ ...base, transport })
      } else throw new Error('Unknown MCP transport')
    } catch {
      issues.push({ code: 'AGENT_PLUGIN_MCP_ENTRY_INVALID', params: { name: key.slice(0, 100) } })
    }
  }
  return servers
}

/** Loads an Agent Plugins 1.0 directory without starting any MCP process. */
export async function loadAgentPlugin(directory: string, dataPath: string): Promise<AgentPluginPackage> {
  const root = isAbsolute(directory) ? await realpath(directory).catch(() => undefined) : undefined
  const value = root && (await jsonObject(root, 'plugin.json').catch(() => undefined))
  if (!root || !value) throw new LocalizedError({ code: 'AGENT_PLUGIN_MANIFEST_INVALID' })
  const manifest = manifestFrom(value)
  await mkdir(dataPath, { recursive: true, mode: 0o700 })
  const data = await realpath(dataPath)
  if (data !== join(await realpath(dirname(dataPath)), basename(dataPath)))
    throw new LocalizedError({ code: 'AGENT_PLUGIN_MANIFEST_INVALID' })
  let skills: SkillRoot | undefined
  try {
    if (await exists(join(root, 'skills'))) {
      const directory = await containedPath(root, 'skills', 'directory')
      skills = { plugin: manifest.name, directory, allowedRoot: root }
    }
  } catch {
    manifest.issues.push({ code: 'AGENT_PLUGIN_SKILLS_INVALID' })
  }
  return {
    ...manifest,
    directory: root,
    skills,
    servers: await mcpServers(root, data, manifest.name, manifest.issues),
  }
}
