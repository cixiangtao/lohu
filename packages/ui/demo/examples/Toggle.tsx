import { useState } from 'react'
import { Mail } from 'lucide-react'
import { Toggle } from '@lohu/ui'

export default function ToggleExample() {
  const [unreadOnly, setUnreadOnly] = useState(false)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Toggle variant="outline" pressed={unreadOnly} onPressedChange={setUnreadOnly}>
          <Mail aria-hidden="true" data-icon="inline-start" />
          只看未读
        </Toggle>
        <output>{unreadOnly ? '2 条未读消息' : '全部 5 条消息'}</output>
      </div>
    </div>
  )
}
