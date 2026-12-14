import { useState } from 'react'
import { Plus, Undo2 } from 'lucide-react'
import { Button, Separator } from '@lohu/ui'

const variants = ['default', 'outline', 'secondary', 'ghost', 'link', 'destructive'] as const
const sizes = ['xs', 'sm', 'default', 'lg'] as const

export default function ButtonExample() {
  const [count, setCount] = useState(0)

  return (
    <div className="demo-stack demo-buttons">
      <section>
        <h2>样式</h2>
        <div className="demo-row">
          {variants.map((variant) => (
            <Button
              key={variant}
              variant={variant}
              onClick={() => setCount(variant === 'destructive' ? 0 : count + 1)}
            >
              {variant}
            </Button>
          ))}
        </div>
      </section>
      <section>
        <h2>尺寸</h2>
        <div className="demo-row">
          {sizes.map((size) => (
            <Button key={size} size={size} variant="outline" onClick={() => setCount(count + 1)}>
              <Plus data-icon="inline-start" />
              {size}
            </Button>
          ))}
        </div>
      </section>
      <Separator />
      <section>
        <h2>交互与禁用状态</h2>
        <div className="demo-row">
          <Button onClick={() => setCount(count + 1)}>
            <Plus data-icon="inline-start" />
            添加任务
          </Button>
          <Button variant="outline" onClick={() => setCount(count + 3)}>
            添加 3 项
          </Button>
          <Button variant="ghost" disabled={!count} onClick={() => setCount(count - 1)}>
            <Undo2 data-icon="inline-start" />
            撤回一项
          </Button>
          <Button variant="destructive" disabled={!count} onClick={() => setCount(0)}>
            清空
          </Button>
        </div>
        <output>待办任务共 {count} 项</output>
      </section>
    </div>
  )
}
