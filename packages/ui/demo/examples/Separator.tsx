import { useState } from 'react'
import { Separator, Toggle } from '@lohu/ui'

export default function SeparatorExample() {
  const [vertical, setVertical] = useState(false)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Toggle variant="outline" pressed={vertical} onPressedChange={setVertical}>
          竖向分隔
        </Toggle>
      </div>
      <div className="demo-row">
        <span>待办 3 项</span>
        <Separator orientation={vertical ? 'vertical' : 'horizontal'} />
        <span>已完成 2 项</span>
      </div>
    </div>
  )
}
