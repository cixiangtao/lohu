import { useContext, useState } from 'react'
import { Button } from '#components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '#components/tooltip'
import { PortalTarget } from '#lib/portal-target'

function Hint({ side, label }: { side: 'top' | 'bottom'; label: string }) {
  const portalContainer = useContext(PortalTarget)
  const [open, setOpen] = useState(false)

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={<Button variant="outline" />}
        closeOnClick={false}
        onClick={() => setOpen(!open)}
      >
        {label}
      </TooltipTrigger>
      <TooltipContent portalContainer={portalContainer} side={side}>
        按 Esc 关闭提示
      </TooltipContent>
    </Tooltip>
  )
}

export default function TooltipExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Hint side="top" label="上方提示" />
        <Hint side="bottom" label="下方提示" />
      </div>
      <span className="demo-caption">悬停、聚焦或轻触按钮查看提示</span>
    </div>
  )
}
