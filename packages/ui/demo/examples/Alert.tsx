import { useState } from 'react'
import { Alert, Button } from '@lohu/ui'

export default function AlertExample() {
  const [failed, setFailed] = useState(true)

  return (
    <div className="demo-stack">
      {failed ? <Alert>同步失败，草稿已保存在本机。</Alert> : <output>草稿同步成功。</output>}
      <div className="demo-row">
        <Button variant="outline" onClick={() => setFailed(!failed)}>
          {failed ? '重试' : '模拟同步失败'}
        </Button>
      </div>
    </div>
  )
}
