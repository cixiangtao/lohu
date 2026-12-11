/** A saved attachment handle, as carried in a user prompt. */
export interface AttachmentReference {
  id: string
  name: string
}

export type AttachmentPreview =
  | { kind: 'file' }
  | { kind: 'image' }
  | { kind: 'text' | 'session'; excerpt: string }

/** Reads attachment lines written by earlier workbenches without changing ordinary prompt text. */
export function splitAttachmentPrompt(prompt: string) {
  const attachments: AttachmentReference[] = []
  if (!prompt.includes('] (attachment ')) return { text: prompt, attachments }
  const lines: string[] = []
  for (const line of prompt.split('\n')) {
    const match = /^\[(.+)\] \(attachment ([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\)(.*)$/u.exec(line)
    if (!match) {
      lines.push(line)
      continue
    }
    attachments.push({ name: match[1], id: match[2] })
    if (match[3]) lines.push(match[3])
  }
  return { text: lines.join('\n'), attachments }
}

/** Keeps the on-disk and model-facing prompt format stable while the editor displays cards. */
export function attachmentPrompt(text: string, attachments: AttachmentReference[]) {
  return [
    text,
    ...attachments.map(({ name, id }) => '[' + name.replace(/[\r\n]+/g, ' ') + '] (attachment ' + id + ')'),
  ]
    .filter(Boolean)
    .join('\n')
}

export function attachmentPromptTitle(prompt: string) {
  const { text, attachments } = splitAttachmentPrompt(prompt)
  return text || attachments.map(({ name }) => name).join(', ')
}
