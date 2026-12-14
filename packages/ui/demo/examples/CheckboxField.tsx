import { useState } from 'react'
import { CheckboxField, FieldGroup, FieldLegend, FieldSet } from '@lohu/ui'

export default function CheckboxFieldExample() {
  const [notify, setNotify] = useState(true)
  return (
    <div className="demo-stack">
      <FieldSet>
        <FieldLegend>任务通知</FieldLegend>
        <FieldGroup>
          <CheckboxField
            label="完成时提醒我"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
          <CheckboxField label="发送邮件（尚未绑定邮箱）" disabled />
        </FieldGroup>
      </FieldSet>
      <output>{notify ? '任务完成后将显示提醒。' : '已关闭提醒。'}</output>
    </div>
  )
}
