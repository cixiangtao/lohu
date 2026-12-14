import { useId, useState } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '#components/field'
import { Input } from '#components/input'

export default function FieldExample() {
  const id = useId()
  const [value, setValue] = useState('')
  const invalid = !value.trim()

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={id}>默认字段</FieldLabel>
        <Input id={id} aria-describedby={id + '-hint'} placeholder="输入文本" />
        <FieldDescription id={id + '-hint'}>字段说明</FieldDescription>
      </Field>
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id + '-required'}>必填字段</FieldLabel>
        <Input
          id={id + '-required'}
          value={value}
          required
          aria-invalid={invalid}
          aria-describedby={invalid ? id + '-error' : undefined}
          onChange={(event) => setValue(event.target.value)}
        />
        {invalid && <FieldError id={id + '-error'}>此字段不能为空。</FieldError>}
      </Field>
    </div>
  )
}
