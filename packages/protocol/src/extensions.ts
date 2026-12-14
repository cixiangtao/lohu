import type { Mode } from './index.ts'
import type { MessageReference } from './messages.ts'

/** Operator-managed MCP connection fields. Credentials are write-only. */
export type McpConnectionInput = {
  name: string
  description: string
  enabled: boolean
  modes: Mode[]
  chatReadOnlyTools?: string[]
} & (
  | { type: 'stdio'; command: string; args: string[]; cwd?: string; env?: Record<string, string> }
  | { type: 'streamable-http'; url: string; headers?: Record<string, string> }
)

export type McpConnection =
  | (Omit<Extract<McpConnectionInput, { type: 'stdio' }>, 'env'> & McpConnectionState)
  | (Omit<Extract<McpConnectionInput, { type: 'streamable-http' }>, 'headers'> & McpConnectionState)

interface McpConnectionState {
  revision: string
  hasCredentials: boolean
  connected: boolean
  source?: string
}

export interface McpCatalogTool {
  readOnly?: boolean
  name: string
  description?: string
}

/** Discovered skill and its availability in the current workspace. */
export interface SkillSummary {
  name: string
  description: string
  source: 'workspace' | 'global' | 'plugin'
  plugin?: string
  enabled: boolean
  /** A higher-precedence skill with the same name is used by the model. */
  shadowed?: true
}

/** Installed Agent Plugins package and the components recognized by Lohu. */
export interface AgentPluginSummary {
  id: string
  name: string
  version?: string
  description?: string
  directory: string
  enabled: boolean
  hasSkills: boolean
  mcpServers: string[]
  issues: MessageReference[]
}
