import { useId, useState } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel, Input } from '@lohu/ui'

export default function FieldExample() {
  const id = useId()
  const [name, setName] = useState('周')
  const invalid = Array.from(name.trim()).length < 2
  return (
    <div className="demo-stack">
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id}>任务名称</FieldLabel>
        <Input
          id={id}
          value={name}
          required
          aria-invalid={invalid}
          aria-describedby={id + '-feedback'}
          onChange={(event) => setName(event.target.value)}
        />
        {invalid ? (
          <FieldError id={id + '-feedback'}>任务名称至少需要两个字符。</FieldError>
        ) : (
          <FieldDescription id={id + '-feedback'}>名称长度符合要求。</FieldDescription>
        )}
      </Field>
    </div>
  )
}
