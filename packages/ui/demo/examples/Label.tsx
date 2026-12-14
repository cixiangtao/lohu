import { useId } from 'react'
import { Field, FieldDescription, Input, Label } from '@lohu/ui'

export default function LabelExample() {
  const id = useId()

  return (
    <div className="demo-stack">
      <Field>
        <Label htmlFor={id}>显示名称</Label>
        <Input id={id} aria-describedby={id + '-hint'} placeholder="填写昵称" />
        <FieldDescription id={id + '-hint'}>点击「显示名称」即可聚焦输入框。</FieldDescription>
      </Field>
    </div>
  )
}
