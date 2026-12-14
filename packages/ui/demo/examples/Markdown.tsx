import { useId, useState } from 'react'
import { Button, Field, FieldLabel, Markdown, Textarea } from '../../src/index.js'

const initialText = `## 项目周报

本周完成了 **组件预览**，支持浅色和深色主题。

- 在 \`README.md\` 中补充启动说明
- 检查手机上的表单布局`

export default function MarkdownExample() {
  const editorId = useId()
  const [text, setText] = useState(initialText)

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={editorId}>Markdown 原文</FieldLabel>
        <Textarea id={editorId} rows={6} value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      <div className="demo-row">
        <strong>实时预览</strong>
        <Button
          variant="outline"
          size="sm"
          disabled={text === initialText}
          onClick={() => setText(initialText)}
        >
          恢复示例
        </Button>
      </div>
      {text.trim() ? <Markdown>{text}</Markdown> : <p>在上方输入 Markdown 内容即可预览。</p>}
    </div>
  )
}
