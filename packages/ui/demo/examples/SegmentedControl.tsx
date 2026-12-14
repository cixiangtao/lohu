import { useState } from 'react'
import { SegmentedControl } from '@lohu/ui'

const options = [
  { value: '', label: '全部' },
  { value: 'today', label: '今天' },
  { value: 'later', label: '明天', disabled: true },
]

export default function SegmentedControlExample() {
  const [period, setPeriod] = useState('today')
  return (
    <div className="demo-stack">
      <SegmentedControl
        aria-label="时间范围"
        items={options}
        value={period}
        onValueChange={setPeriod}
        variant="outline"
        spacing={0}
      />
      <output>{period === 'today' ? '今天有 2 项任务' : '共有 5 项任务'}</output>
    </div>
  )
}
