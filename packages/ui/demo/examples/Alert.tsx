import { useState } from 'react'
import { CircleAlert, CircleHelp } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '#components/alert'
import { Button } from '#components/button'

export default function AlertExample() {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="demo-stack">
      <Alert>
        <CircleHelp aria-hidden="true" />
        <AlertTitle>常规提示</AlertTitle>
        <AlertDescription>
          在标题下方补充说明。{expanded && '较长的文字会在图标右侧换行，与标题对齐。'}
        </AlertDescription>
        <AlertAction>
          <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起' : '展开'}
          </Button>
        </AlertAction>
      </Alert>
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>错误提示</AlertTitle>
        <AlertDescription>说明问题和解决方法。</AlertDescription>
      </Alert>
    </div>
  )
}
