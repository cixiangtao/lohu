import { useState } from 'react'
import { PreferenceSelect } from '@lohu/ui'

export default function PreferenceSelectExample() {
  const [color, setColor] = useState('blue')
  return (
    <div className="demo-stack">
      <PreferenceSelect
        label="日历颜色"
        description="用颜色区分不同日历。"
        value={color}
        onChange={setColor}
        options={[
          { value: 'blue', label: '蓝色', swatch: 'blue' },
          { value: 'teal', label: '青绿', swatch: 'teal' },
          { value: 'rose', label: '玫红', swatch: 'rose' },
        ]}
      />
    </div>
  )
}
