import { useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { IconButton, Tooltip } from '@lohu/ui'

export default function TooltipExample() {
  const [showHelp, setShowHelp] = useState(false)
  const help = '草稿只保存在当前设备上。'

  return (
    <div className="demo-stack">
      <div className="demo-row">
        <span>自动保存</span>
        <Tooltip label={help}>
          <IconButton
            label="草稿保存说明"
            aria-description={help}
            variant="outline"
            aria-pressed={showHelp}
            onClick={() => setShowHelp(!showHelp)}
          >
            <CircleHelp aria-hidden="true" />
          </IconButton>
        </Tooltip>
      </div>
      {showHelp && <output>{help}</output>}
    </div>
  )
}
