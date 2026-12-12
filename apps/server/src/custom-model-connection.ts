import { createHash } from 'node:crypto'
import {
  isProviderModelId,
  LocalizedError,
  modelProtocols,
  type CustomModelConnection,
  type ModelProtocol,
} from '@lohu/protocol'

function readBaseURL(value: unknown) {
  const address = typeof value === 'string' ? value.trim() : ''
  const url = URL.parse(address)
  if (
    !url ||
    !/^https?:\/\//i.test(address) ||
    address.length > 2048 ||
    url.href.length > 2048 ||
    /[\s\\?#]/u.test(address) ||
    url.username ||
    url.password
  )
    throw new LocalizedError({ code: 'INVALID_MODEL_BASE_URL' })
  return url.href.replace(/\/+$/, '')
}

function readPath(value: unknown, baseURL: string, protocol: ModelProtocol) {
  if (value === undefined || value === '') return modelProtocols[protocol].path
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    /[\s\\#]/u.test(value) ||
    /^(?:\/\/|[a-z][\w+.-]*:|\?)/i.test(value)
  )
    throw new LocalizedError({ code: 'INVALID_MODEL_PATH' })
  const root = baseURL + '/'
  const dest = URL.parse(value.replace(/^\//, ''), root)
  if (
    !dest?.href.startsWith(root) ||
    dest.href.length > root.length + 2048 ||
    dest.pathname === new URL(root).pathname
  )
    throw new LocalizedError({ code: 'INVALID_MODEL_PATH' })
  return '/' + dest.href.slice(root.length)
}

function modelIds(value: unknown) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 256 || !value.every(isProviderModelId))
    throw new LocalizedError({ code: 'INVALID_PROVIDER_MODELS' })
  return [...new Set(value)]
}

export function readCustomConnection(input: Record<string, unknown>): CustomModelConnection {
  const baseURL = readBaseURL(input.baseURL)
  if (
    input.name !== undefined &&
    (typeof input.name !== 'string' ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.name) ||
      input.name.trim().length > 80)
  )
    throw new LocalizedError({ code: 'INVALID_PROVIDER_NAME' })
  const name = input.name?.trim() || new URL(baseURL).host.slice(0, 80)
  const protocol = input.protocol === undefined ? 'chat-completions' : input.protocol
  if (protocol !== 'chat-completions' && protocol !== 'responses' && protocol !== 'messages')
    throw new LocalizedError({ code: 'INVALID_MODEL_PROTOCOL' })
  const requestPath = readPath(input.requestPath, baseURL, protocol)
  const auth = input.auth === undefined ? modelProtocols[protocol].auth : input.auth
  if (auth !== 'bearer' && auth !== 'header' && auth !== 'none')
    throw new LocalizedError({ code: 'INVALID_MODEL_AUTH' })
  let keyHeader: string | undefined
  if (auth === 'header') {
    const header = input.keyHeader === undefined ? 'x-api-key' : input.keyHeader
    if (
      typeof header !== 'string' ||
      !/^[a-z][a-z0-9-]{0,79}$/i.test(header) ||
      /^(?:host|connection|content-length|content-type|transfer-encoding|accept|anthropic-version|cookie|proxy-.+|sec-.+)$/i.test(
        header,
      )
    )
      throw new LocalizedError({ code: 'INVALID_MODEL_AUTH' })
    keyHeader = header.toLowerCase()
  }
  const images = modelIds(input.imageModelIds)
  if (protocol === 'chat-completions' && images.length)
    throw new LocalizedError({ code: 'WORKSPACE_IMAGE_PROTOCOL' })
  if (input.stream !== undefined && typeof input.stream !== 'boolean')
    throw new LocalizedError({ code: 'INVALID_MODEL_SETTINGS' })
  return {
    name,
    baseURL,
    protocol,
    requestPath,
    auth,
    keyHeader,
    stream: input.stream ?? true,
    modelIds: modelIds(input.modelIds),
    ...(images.length && { imageModelIds: images }),
  }
}

export function customConnectionId({ baseURL, protocol, requestPath }: CustomModelConnection) {
  // Keep IDs already stored in Work tasks, schedules and browser preferences.
  const identity =
    protocol === 'chat-completions' && requestPath === modelProtocols[protocol].path
      ? baseURL
      : JSON.stringify([baseURL, protocol, requestPath])
  return 'custom-' + createHash('sha256').update(identity).digest('hex').slice(0, 24)
}
