import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, type ToolScope } from '@lohu/core'
import { createCommandTools } from './command-tools.ts'
import { attachmentStore } from './attachments.ts'
import { openSchedules, type ScheduleStore } from './schedules.ts'
import { webTools } from './web-tools.ts'
import { searchWeb } from '@lohu/providers'
import { skillsPlugin } from '@lohu/plugin-skills'
import { openComputerAccess } from './computer-access.ts'
import { openComputerUse } from './computer-use.ts'
import { webServer } from './http.ts'
import { openMcpSettings } from './mcp-settings.ts'
import { openModelSettings } from './model-settings.ts'
import { openPluginSettings } from './plugin-settings.ts'
import { openSkillSettings } from './skill-settings.ts'

interface ServerOptions {
  assets: string
  devWebOrigin?: URL
  data: string
  managedWorkspaceRoot: string
  port: number
  workspace?: string
  legacyDefaultWorkspace?: string
  mcpConfig?: string
  skillsDirectory?: string
}

/** Starts the shared workbench on loopback. Pass port zero to let the OS choose a port. */
export async function startLohuServer(options: ServerOptions) {
  const {
    assets,
    data,
    managedWorkspaceRoot,
    workspace,
    legacyDefaultWorkspace,
    mcpConfig,
    skillsDirectory,
  } = options
  await mkdir(data, { recursive: true, mode: 0o700 })
  const settings = await openModelSettings(join(data, '.model-settings.json'))
  const plugins = await openPluginSettings(join(data, 'plugins.json'), join(data, 'plugin-data'))
  const mcp = await openMcpSettings(
    mcpConfig ?? join(data, 'mcp.json'),
    Boolean(mcpConfig),
    plugins.mcpServers,
  )
  const skills = await openSkillSettings(
    join(data, 'skill-settings.json'),
    skillsDirectory ?? [join(data, 'skills'), join(homedir(), '.agents', 'skills')],
    plugins.skillRoots,
  )
  function web() {
    const openai = settings.active('openai')
    return webTools(openai && ((query, signal) => searchWeb(openai.apiKey, query, signal)))
  }
  const attachments = attachmentStore(join(data, 'attachments'))
  let schedules: ScheduleStore | undefined
  const runtime = await createRuntime({
    projectContext: {
      userFiles: [join(data, 'AGENTS.md'), join(homedir(), '.agents', 'AGENTS.md')],
      includeTime: process.env.LOHU_CONTEXT_TIME === '1',
      timeZone: process.env.LOHU_CONTEXT_TIME_ZONE,
      includeTmux: process.env.LOHU_CONTEXT_TMUX === '1',
    },
    profile: 'scripted',
    toolApprovals: true,
    computerAccess: await openComputerAccess(join(data, 'computer-access.json')),
    database: join(data, 'sessions.sqlite'),
    directory: workspace ?? managedWorkspaceRoot,
    managedWorkspaceRoot: workspace ? undefined : managedWorkspaceRoot,
    legacyDefaultWorkspace,
    plugins: {
      modelProvider: settings.modelProvider,
      skillProvider: skillsPlugin(skills.catalog),
      toolProvider: {
        provide: ['toolProvider'],
        async apply(ctx) {
          ctx.effect(() => mcp.controller.close)
          const commands = createCommandTools()
          ctx.effect(() => () => commands.close())
          const computer = await openComputerUse().catch((error: unknown) => {
            console.warn('Lohu Computer Use:', error instanceof Error ? error.message : 'SDK unavailable')
          })
          if (computer) ctx.effect(() => computer.close)
          ctx.provide('toolProvider', {
            forScope: (scope: ToolScope) => [
              ...(computer?.provider.forScope(scope) ?? []),
              ...mcp.controller.provider.forScope(scope),
              ...commands.forScope(scope),
              ...(schedules ? [schedules.forScope(scope)] : []),
              web(),
              attachments.reader,
            ],
          })
        },
      },
    },
  })
  schedules = openSchedules(join(data, 'schedules.sqlite'), runtime)
  const server = webServer(runtime, assets, settings, undefined, {
    devWebOrigin: options.devWebOrigin,
    mcp,
    skills,
    plugins,
    attachments,
    schedules,
  })
  try {
    server.listen(options.port, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Lohu did not bind a local TCP port')
    return { port: address.port, profile: runtime.profile, close }
  } catch (error) {
    await close()
    throw error
  }

  async function close() {
    schedules?.close()
    server.close()
    server.closeAllConnections()
    await runtime.close()
  }
}
