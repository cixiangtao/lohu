import { useId } from 'react'
import { Field } from '#components/field'
import { Input } from '#components/input'
import { Label } from '#components/label'

export default function LabelExample() {
  const id = useId()

  return (
    <div className="demo-stack">
      <Field>
        <Label htmlFor={id}>默认标签</Label>
        <Input id={id} placeholder="点击标签聚焦" />
      </Field>
      <Field className="group" data-disabled="true">
        <Label htmlFor={id + '-disabled'}>禁用标签</Label>
        <Input id={id + '-disabled'} disabled placeholder="已禁用" />
      </Field>
    </div>
  )
}
