import { useId, useState } from 'react'
import { Field, FieldLabel, OptionSelect } from '@lohu/ui'

const filters = [
  { value: '', label: '全部任务' },
  { value: 'active', label: '进行中' },
  { value: 'done', label: '已完成' },
]
const tasks = ['active', 'done', 'active']

export default function OptionSelectExample() {
  const id = useId()
  const [status, setStatus] = useState('')
  const matches = tasks.filter((task) => !status || task === status)

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={id}>任务状态</FieldLabel>
        <OptionSelect id={id} items={filters} value={status} onValueChange={setStatus} />
      </Field>
      <output htmlFor={id}>符合条件的任务共 {matches.length} 项</output>
    </div>
  )
}
