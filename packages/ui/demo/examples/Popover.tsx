import { useState } from 'react'
import { Button, CheckboxField, Popover } from '@lohu/ui'

export default function PopoverExample() {
  const [open, setOpen] = useState(false)
  const [archived, setArchived] = useState(false)
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Popover
          label="筛选会话"
          trigger={<Button variant="outline">筛选会话</Button>}
          open={open}
          onOpenChange={setOpen}
        >
          <div className="demo-stack">
            <CheckboxField
              label="包含已归档"
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />
            <Button size="sm" onClick={() => setOpen(false)}>
              完成
            </Button>
          </div>
        </Popover>
        <output>共 {archived ? 8 : 5} 条会话</output>
      </div>
    </div>
  )
}
