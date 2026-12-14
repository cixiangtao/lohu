import { useState } from 'react'
import { ColorPicker, type HexColor } from '@lohu/ui'

export default function ColorPickerExample() {
  const [color, setColor] = useState<HexColor>('#7c3aed')

  return (
    <div className="demo-stack">
      <ColorPicker value={color} onChange={setColor} />
      <output>已选颜色 · {color.toUpperCase()}</output>
    </div>
  )
}
