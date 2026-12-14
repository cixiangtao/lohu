import { useId, useState } from 'react'
import { Field, FieldLabel, Input } from '@lohu/ui'

export default function InputExample() {
  const id = useId()
  const [title, setTitle] = useState('周末徒步计划')

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={id}>会话标题</FieldLabel>
        <Input
          id={id}
          value={title}
          placeholder="输入标题"
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <output htmlFor={id}>侧栏预览 · {title.trim() || '未命名会话'}</output>
    </div>
  )
}
