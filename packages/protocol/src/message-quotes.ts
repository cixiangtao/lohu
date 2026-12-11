import { attachmentPrompt, splitAttachmentPrompt } from './attachments.ts'
import { LocalizedError } from './messages.ts'

/** Insert a plain Markdown blockquote at an editor offset, keeping attachment handles outside the quote. */
export function insertMessageQuote(prompt: string, selection: string, position?: number) {
  const { text, attachments } = splitAttachmentPrompt(prompt)
  const at = Math.max(0, Math.min(position ?? text.length, text.length))
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lines = selection
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .split('\n')
  const quote = lines.map((line) => '> ' + line).join('\n')
  const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : ''
  const gap = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const head = before + lead + quote
  const value = attachmentPrompt(head + gap + after, attachments)
  if (value.length > 8000) throw new LocalizedError({ code: 'QUOTE_TOO_LONG' })
  return { value, caret: head.length + 2 }
}

/** Identify explicit quote lines without interpreting the rest of a user message as Markdown. */
export function messageQuoteBlocks(text: string) {
  if (!/^ {0,3}>/m.test(text)) return [{ quoted: false, text }]
  const blocks: { quoted: boolean; lines: string[] }[] = []
  let fence: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    const quote = !fence && /^ {0,3}> ?(.*)$/.exec(line)
    const quoted = !!quote
    if (marker && !fence) fence = marker[1]
    else if (marker && fence && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined
    let block = blocks.at(-1)
    if (!block || block.quoted !== quoted) {
      block = { quoted, lines: [] }
      blocks.push(block)
    }
    block.lines.push(quote ? quote[1] : line)
  }
  return blocks.map(({ quoted, lines }) => ({ quoted, text: lines.join('\n') }))
}
