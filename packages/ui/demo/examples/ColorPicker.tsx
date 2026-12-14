import { useState } from 'react'
import ColorPicker from '#components/color-picker'
import type { HexColor } from '../../src/theme.js'

export default function ColorPickerExample() {
  const [color, setColor] = useState<HexColor>('#7c3aed')

  return <ColorPicker value={color} onChange={setColor} />
}
