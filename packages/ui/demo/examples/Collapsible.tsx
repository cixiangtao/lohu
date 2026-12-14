import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '#components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#components/collapsible'

export default function CollapsibleExample() {
  const [open, setOpen] = useState(true)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="demo-stack">
        <div className="demo-row">
          <CollapsibleTrigger render={<Button variant="outline" />}>
            {open ? <ChevronDown /> : <ChevronRight />}
            {open ? '收起内容' : '展开内容'}
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>折叠面板的正文</CollapsibleContent>
      </div>
    </Collapsible>
  )
}
