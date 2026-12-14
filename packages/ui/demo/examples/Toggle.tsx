import { Bookmark, Pin, Star } from 'lucide-react'
import { Toggle } from '#components/toggle'

export default function ToggleExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Toggle>
          <Star />
          收藏
        </Toggle>
        <Toggle defaultPressed>
          <Bookmark />
          书签
        </Toggle>
        <Toggle disabled>
          <Pin />
          置顶
        </Toggle>
      </div>
      <div className="demo-row">
        {(['sm', 'default', 'lg'] as const).map((size) => (
          <Toggle key={size} size={size} variant="outline" defaultPressed={size === 'default'}>
            {size}
          </Toggle>
        ))}
      </div>
    </div>
  )
}
