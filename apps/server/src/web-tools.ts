import { lookup } from 'node:dns/promises'
import { get as http } from 'node:http'
import { get as https } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio/slim'
import type { ToolService, WebSearch } from '@lohu/core'
import { LocalizedError } from '@lohu/protocol'
import { objectOf } from '@lohu/plugin-mcp'
import { tool } from './tool-definition.ts'

const maxBytes = 2 * 1024 * 1024
/** Fetches a bounded public page, pinning each connection to its validated DNS answer. */
export async function fetchPage(address: string, signal?: AbortSignal, approveProxy = false) {
  let url = new URL(address)
  const approvedOrigin = approveProxy ? url.origin : undefined
  const timeout = AbortSignal.timeout(20_000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  for (let hop = 0; hop <= 5; hop++) {
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Expected a public HTTP or HTTPS URL')
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const ips = isIP(hostname)
      ? [{ address: hostname, family: isIP(hostname) }]
      : await lookup(hostname, { all: true })
    // A trusted local TUN may resolve HTTPS names into its synthetic benchmark network.
    const synthetic =
      !isIP(hostname) &&
      url.protocol === 'https:' &&
      ips.length > 0 &&
      ips.every(({ address }) => /^198\.(18|19)\./.test(address))
    if (synthetic && process.env.LOHU_WEB_FAKE_IP !== '1' && approvedOrigin !== url.origin) {
      throw new LocalizedError({ code: 'WEB_PROXY_APPROVAL', params: { url: url.href } })
    }
    if (
      !synthetic &&
      (!ips.length || ips.some(({ address }) => ipaddr.process(address).range() !== 'unicast'))
    )
      throw new Error('Expected a public internet address')
    const ip = ips[0]!
    const get = url.protocol === 'https:' ? https : http
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      get(
        url,
        {
          agent: false,
          signal: abort,
          family: ip.family,
          lookup: (_host, _options, callback) => callback(null, ip.address, ip.family),
          headers: { 'User-Agent': 'Lohu/0.1', Accept: 'text/html,text/plain,application/json,text/*;q=0.8' },
        },
        resolve,
      ).on('error', reject)
    })
    try {
      const status = response.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        url = new URL(response.headers.location, url)
        continue
      }
      if (status < 200 || status >= 300) throw new Error('HTTP ' + status)
      const mime = response.headers['content-type'] ?? ''
      if (!/^(?:text\/|application\/(?:json|xml|xhtml\+xml)\b)/i.test(mime))
        throw new Error('Unsupported page type: ' + mime)
      const chunks: Buffer[] = []
      let bytes = 0
      for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > maxBytes) throw new Error('Page exceeds 2 MiB')
        chunks.push(chunk)
      }
      let content = new TextDecoder(/charset=["']?([\w-]+)/i.exec(mime)?.[1] ?? 'utf-8').decode(
        Buffer.concat(chunks),
      )
      let title = url.hostname
      if (/html/i.test(mime)) {
        const $ = load(content)
        title = $('title').first().text().trim() || title
        $('script,style,noscript,template,svg,head').remove()
        $('p,br,li,div,h1,h2,h3,tr').append('\n')
        content = ($('main,article').first().text() || $.root().text())
          .replace(/[^\S\n]+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim()
      }
      return { url: url.href, title, text: content.slice(0, 32_000), truncated: content.length > 32_000 }
    } finally {
      response.destroy()
    }
  }
  throw new Error('Too many redirects')
}

/** Shares search and retrieval between Chat and Work and records their sources as tool results. */
export function webTools(search?: WebSearch): ToolService {
  const target = search && { provider: search.provider, model: search.model }
  const descriptionMessage = { code: 'TOOL_WEB_SEARCH', params: target } as const
  return {
    readOnly: true,
    catalog: [
      ...(search ? [tool('web_search', descriptionMessage, { query: { type: 'string' } })] : []),
      tool(
        'web_fetch',
        'TOOL_WEB_FETCH',
        {
          url: { type: 'string' },
          use_proxy_dns: {
            type: 'boolean',
            description:
              'Set only when requested by a proxy DNS error. Tool access settings apply to this HTTPS origin.',
          },
        },
        ['url'],
      ),
    ],
    approval(call) {
      if (call.name !== 'web_fetch') return
      const args = objectOf(JSON.parse(call.args))
      if (args?.use_proxy_dns === true && typeof args.url === 'string')
        return { kind: 'proxy', url: args.url }
    },
    async execute(call, signal) {
      const args = objectOf(JSON.parse(call.args))
      if (call.name === 'web_fetch' && typeof args?.url === 'string')
        return JSON.stringify(await fetchPage(args.url, signal, args.use_proxy_dns === true))
      if (
        call.name === 'web_search' &&
        search &&
        typeof args?.query === 'string' &&
        args.query.trim() &&
        args.query.length <= 1000
      ) {
        try {
          const result = await search.search(args.query.trim(), signal)
          return JSON.stringify({ ...target, summary: result.summary, sources: result.sources })
        } catch {
          signal?.throwIfAborted()
          // Provider error bodies can contain key fragments or other private request details.
          throw new LocalizedError({ code: 'WEB_SEARCH_FAILED', params: target })
        }
      }
      throw new Error('Invalid web tool arguments')
    },
  }
}
