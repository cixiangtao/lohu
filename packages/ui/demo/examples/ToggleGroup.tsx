import { useState } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@lohu/ui'

export default function ToggleGroupExample() {
  const [sections, setSections] = useState(['进展', '计划'])

  return (
    <div className="demo-stack">
      <ToggleGroup
        multiple
        variant="outline"
        aria-label="周报栏目"
        value={sections}
        onValueChange={setSections}
      >
        <ToggleGroupItem value="进展">进展</ToggleGroupItem>
        <ToggleGroupItem value="风险">风险</ToggleGroupItem>
        <ToggleGroupItem value="计划">计划</ToggleGroupItem>
      </ToggleGroup>
      <output>{sections.length ? '周报包含' + sections.join('、') : '尚未选择栏目'}</output>
    </div>
  )
}
