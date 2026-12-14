import { useState } from 'react'
import { BrandMark, Slider } from '@lohu/ui'

export default function BrandMarkExample() {
  const [size, setSize] = useState(48)
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <BrandMark size={size} />
        <output>Lohu · {size} px</output>
      </div>
      <Slider
        min={16}
        max={80}
        step={4}
        value={size}
        getAriaLabel={() => '标志尺寸'}
        onValueChange={(value) => {
          if (typeof value === 'number') setSize(value)
        }}
      />
    </div>
  )
}
