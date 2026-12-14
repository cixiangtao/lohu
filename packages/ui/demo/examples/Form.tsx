import { useId, useState } from 'react'
import { Field, FieldLabel, Input, OptionSelect, Slider } from '../../src/index.js'

const schedules = [
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '周一至周五' },
  { value: 'friday', label: '每周五' },
]

export default function FormExample() {
  const nameId = useId()
  const scheduleId = useId()
  const [name, setName] = useState('整理项目进展')
  const [schedule, setSchedule] = useState('friday')
  const [hour, setHour] = useState(17)
  const frequency = schedules.find((item) => item.value === schedule)?.label

  return (
    <div className="demo-stack">
      <Field>
        <FieldLabel htmlFor={nameId}>任务名称</FieldLabel>
        <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={scheduleId}>重复周期</FieldLabel>
        <OptionSelect id={scheduleId} items={schedules} value={schedule} onValueChange={setSchedule} />
      </Field>
      <Field>
        <span>开始时间 · {hour} 点</span>
        <Slider
          min={0}
          max={23}
          value={hour}
          getAriaLabel={() => '开始时间'}
          getAriaValueText={(_, value) => `${value} 点`}
          onValueChange={(value) => {
            if (typeof value === 'number') setHour(value)
          }}
        />
      </Field>
      <output>
        预览 · {frequency} {String(hour).padStart(2, '0')}:00 {name.trim() || '未命名任务'}
      </output>
    </div>
  )
}
