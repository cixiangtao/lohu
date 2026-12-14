import { useState } from 'react'
import { SegmentedControl } from '#components/segmented-control'

const options = [
  { value: '', label: '全部' },
  { value: 'open', label: '进行中' },
  { value: 'closed', label: '已结束', disabled: true },
]

export default function SegmentedControlExample() {
  const [value, setValue] = useState('open')
  return (
    <div className="demo-row demo-segments">
      <SegmentedControl aria-label="常规分段" items={options} value={value} onValueChange={setValue} />
      <SegmentedControl
        aria-label="描边分段"
        items={options}
        value={value}
        onValueChange={setValue}
        variant="outline"
        spacing={0}
      />
    </div>
  )
}
