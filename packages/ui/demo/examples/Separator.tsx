import { Separator } from '#components/separator'

export default function SeparatorExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <span>左侧</span>
        <Separator orientation="vertical" />
        <span>右侧</span>
      </div>
      <Separator />
      <span>下方</span>
    </div>
  )
}
