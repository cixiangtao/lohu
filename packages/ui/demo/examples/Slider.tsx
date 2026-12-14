import { useState } from 'react'
import { Slider } from '@lohu/ui'

export default function SliderExample() {
  const [hours, setHours] = useState<readonly number[]>([9, 18])

  return (
    <div className="demo-stack">
      <output>
        提醒时段 · {hours[0]} 点至 {hours[1]} 点
      </output>
      <Slider
        min={0}
        max={23}
        minStepsBetweenValues={1}
        value={hours}
        getAriaLabel={(index) => (index === 0 ? '开始时间' : '结束时间')}
        getAriaValueText={(_, value) => `${value} 点`}
        onValueChange={(value) => {
          if (typeof value !== 'number') setHours(value)
        }}
      />
    </div>
  )
}
