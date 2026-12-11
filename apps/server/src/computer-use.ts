import { selectToolImages, ToolOutcomeUnknown, type ToolProvider, type ToolService } from '@lohu/core'
import { objectOf } from '@lohu/plugin-mcp'
import { LocalizedError } from '@lohu/protocol'
import type { CuaDriver } from '@trycua/cua-driver'

type DesktopDriver = Pick<CuaDriver, 'listToolsJson' | 'callTool' | 'shutdown' | 'uniffiDestroy'>

const desktopOperations = new Set([
  'check_permissions',
  'list_apps',
  'launch_app',
  'list_windows',
  'get_window_state',
  'click',
  'type_text',
  'press_key',
  'hotkey',
  'scroll',
])
const managedArguments = new Set([
  'session',
  'prompt',
  'probe_direct_capture',
  'screenshot_out_file',
  'debug_image_out',
  'additional_arguments',
  'webkit_inspector_port',
  'locked_input',
])

async function loadEmbeddedDriver() {
  const { CuaDriver } = await import('@trycua/cua-driver')
  const driver = CuaDriver.create({ embedded: true, claudeCodeCompatibility: false })
  if (CuaDriver.instanceOf(driver)) return driver
  await driver.shutdown()
  throw new Error('Cua Driver did not start in embedded mode')
}

/** Exposes the embedded driver's desktop tools in Work and owns its native handle. */
export async function openComputerUse(load: () => Promise<DesktopDriver> = loadEmbeddedDriver) {
  const driver = await load()
  async function close() {
    try {
      await driver.shutdown()
    } finally {
      driver.uniffiDestroy()
    }
  }

  try {
    const inventory = objectOf(JSON.parse(await driver.listToolsJson()))?.tools
    if (!Array.isArray(inventory)) throw new Error('Cua Driver did not return a tool catalog')
    const operations = new Map<
      string,
      { nativeName: string; description: string; parameters: Record<string, unknown>; session: boolean }
    >()

    for (const entry of inventory as unknown[]) {
      const tool = objectOf(entry)
      const name = tool?.name
      if (!tool || typeof name !== 'string' || !desktopOperations.has(name)) continue
      const schema = objectOf(tool.inputSchema)
      const fields = objectOf(schema?.properties) ?? {}
      const properties = Object.fromEntries(
        Object.entries(fields).filter(([key]) => !managedArguments.has(key)),
      )
      const description = typeof tool.description === 'string' ? tool.description : name
      operations.set(`computer_${name}`, {
        nativeName: name,
        description: `Local desktop (Work). ${description}`,
        parameters: { ...schema, type: 'object', properties, additionalProperties: false },
        session: Object.hasOwn(fields, 'session'),
      })
    }
    if (!operations.size) throw new Error('Cua Driver returned no supported desktop tools')

    const catalog = [...operations].map(([name, { description, parameters }]) => ({
      name,
      description,
      parameters,
    }))
    const forRun = (runId?: string): ToolService => ({
      catalog,
      approval(call) {
        return { kind: 'computer', tool: call.name }
      },
      async execute(call, signal, _reportChange, reportImages) {
        if (!runId) throw new LocalizedError({ code: 'COMPUTER_USE_NOT_RUNNING' })
        signal?.throwIfAborted()
        const operation = operations.get(call.name)
        let args: Record<string, unknown> | undefined
        try {
          args = objectOf(JSON.parse(call.args))
        } catch {
          throw new LocalizedError({ code: 'COMPUTER_USE_INVALID' })
        }
        const properties = objectOf(operation?.parameters.properties) ?? {}
        if (!operation || !args || Object.keys(args).some((key) => !Object.hasOwn(properties, key)))
          throw new LocalizedError({ code: 'COMPUTER_USE_INVALID' })

        const input = operation.session ? { ...args, session: runId } : args
        const result = await driver
          .callTool(operation.nativeName, JSON.stringify(input), signal && { signal })
          .catch((error: unknown) => {
            signal?.throwIfAborted()
            throw new ToolOutcomeUnknown(
              error instanceof Error ? error.message : { code: 'TOOL_EXECUTION_FAILED' },
            )
          })
        signal?.throwIfAborted()
        const summary = [result.text, result.structuredJson]
          .filter((text, index, parts) => text && parts.indexOf(text) === index)
          .join('\n')
        if (result.isError) throw new Error(summary || result.errorCode || 'Desktop tool failed')

        const images = selectToolImages(
          result.images.map(({ mimeType, dataBase64 }) => ({ mimeType, data: dataBase64 })),
        )
        if (images.length) reportImages?.(images)
        if (!result.images.length) return summary
        return `[Desktop images: ${images.length} attached, ${result.images.length - images.length} skipped]\n${summary}`
      },
    })

    const provider: ToolProvider = {
      forScope: ({ mode, runId }) => (mode === 'work' ? [forRun(runId)] : []),
    }
    return { provider, close }
  } catch (error) {
    await close()
    throw error
  }
}
