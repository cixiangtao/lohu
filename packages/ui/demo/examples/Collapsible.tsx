import { useState } from 'react'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from '@lohu/ui'

export default function CollapsibleExample() {
  const [open, setOpen] = useState(false)

  return (
    <div className="demo-stack">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger render={<Button variant="outline" />}>
          {open ? '收起集合信息' : '展开集合信息'}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p>周六 8:30 在公园北门集合，记得带水和午餐。</p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
