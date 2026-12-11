import { expect, test } from 'vitest'
import {
  attachmentPrompt,
  insertMessageQuote,
  messageQuoteBlocks,
  splitAttachmentPrompt,
} from '@lohu/protocol'

test('选区保留分行和缩进，插入光标位置后原草稿与附件仍完整', () => {
  const attachment = { name: '资料.txt', id: crypto.randomUUID() }
  const text = '问题\n\n补充说明'
  const { value, caret } = insertMessageQuote(attachmentPrompt(text, [attachment]), '  缩进\r\n\r\n第二行', 2)
  const result = splitAttachmentPrompt(value)
  expect(result.attachments).toEqual([attachment])
  expect(result.text).toBe('问题\n\n>   缩进\n> \n> 第二行\n\n补充说明')
  expect(result.text.slice(caret)).toBe('补充说明')
  expect(messageQuoteBlocks(result.text).filter((part) => part.quoted)).toEqual([
    { quoted: true, text: '  缩进\n\n第二行' },
  ])
  expect(() => insertMessageQuote('草'.repeat(7995), '不能悄悄截断的文字')).toThrow()
})

test('普通消息保留原样，代码围栏中的大于号保留为输入文本', () => {
  const body = '~~~sh\n> outfile\n~~~\n\n> 真正的引用\n普通提问 3 > 2'
  expect(messageQuoteBlocks(body)).toEqual([
    { quoted: false, text: '~~~sh\n> outfile\n~~~\n' },
    { quoted: true, text: '真正的引用' },
    { quoted: false, text: '普通提问 3 > 2' },
  ])
  expect(messageQuoteBlocks('普通文字\n第二段')).toEqual([{ quoted: false, text: '普通文字\n第二段' }])
})
