import { useState } from 'react'
import { Plus, Undo2 } from 'lucide-react'
import { Button } from '../../src/index.js'

export default function ButtonExample() {
  const [count, setCount] = useState(0)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Button size="lg" onClick={() => setCount(count + 1)}>
          <Plus aria-hidden="true" data-icon="inline-start" />
          添加任务
        </Button>
        <Button variant="outline" onClick={() => setCount(count + 3)}>
          添加 3 项
        </Button>
      </div>
      <div className="demo-row">
        <output>待办任务共 {count} 项</output>
        <Button variant="ghost" size="sm" disabled={!count} onClick={() => setCount(count - 1)}>
          <Undo2 aria-hidden="true" data-icon="inline-start" />
          撤回一项
        </Button>
        <Button variant="destructive" size="sm" disabled={!count} onClick={() => setCount(0)}>
          清空
        </Button>
      </div>
    </div>
  )
}
