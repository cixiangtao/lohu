import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Underline } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '#components/toggle-group'

export default function ToggleGroupExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <span className="demo-caption">单选</span>
        <ToggleGroup aria-label="对齐方式" defaultValue={['left']} variant="outline" spacing={0}>
          <ToggleGroupItem value="left" aria-label="左对齐">
            <AlignLeft />
          </ToggleGroupItem>
          <ToggleGroupItem value="center" aria-label="居中对齐">
            <AlignCenter />
          </ToggleGroupItem>
          <ToggleGroupItem value="right" aria-label="右对齐">
            <AlignRight />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="demo-row">
        <span className="demo-caption">多选</span>
        <ToggleGroup multiple aria-label="文本格式" defaultValue={['bold', 'italic']}>
          <ToggleGroupItem value="bold" aria-label="加粗">
            <Bold />
          </ToggleGroupItem>
          <ToggleGroupItem value="italic" aria-label="斜体">
            <Italic />
          </ToggleGroupItem>
          <ToggleGroupItem value="underline" aria-label="下划线">
            <Underline />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  )
}
