import { Button, Dialog, DialogBody } from '@lohu/ui'

export default function SheetExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <Dialog side="left" title="会话目录" trigger={<Button variant="outline">左侧目录</Button>}>
          <DialogBody>
            <strong>最近打开</strong>
            <p>项目周报</p>
            <p>周末徒步计划</p>
          </DialogBody>
        </Dialog>
        <Dialog side="right" title="会话详情" trigger={<Button>会话详情</Button>}>
          <DialogBody>
            <strong>项目周报</strong>
            <p>每周五整理本周进展和下周计划。</p>
          </DialogBody>
        </Dialog>
      </div>
    </div>
  )
}
