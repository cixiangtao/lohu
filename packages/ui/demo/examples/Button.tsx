import { Plus } from 'lucide-react'
import { Button } from '#components/button'

const variants = ['default', 'outline', 'secondary', 'ghost', 'link', 'destructive'] as const
const sizes = ['xs', 'sm', 'default', 'lg'] as const
const icons = ['icon-xs', 'icon-sm', 'icon', 'icon-lg'] as const

export default function ButtonExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <span className="demo-caption">样式</span>
        {variants.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
      </div>
      <div className="demo-row">
        <span className="demo-caption">尺寸</span>
        {sizes.map((size) => (
          <Button key={size} size={size} variant="outline">
            <Plus data-icon="inline-start" />
            {size}
          </Button>
        ))}
      </div>
      <div className="demo-row">
        <span className="demo-caption">图标</span>
        {icons.map((size) => (
          <Button key={size} size={size} aria-label={size} title={size}>
            <Plus />
          </Button>
        ))}
      </div>
      <div className="demo-row">
        <span className="demo-caption">禁用</span>
        {variants.map((variant) => (
          <Button key={variant} variant={variant} disabled>
            {variant}
          </Button>
        ))}
      </div>
    </div>
  )
}
