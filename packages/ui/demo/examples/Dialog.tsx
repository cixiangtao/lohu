import { useState } from 'react'
import { Button, Dialog, Popover } from '../../src/index.js'

export default function DialogExample() {
  const [pinned, setPinned] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const action = pinned ? '取消置顶' : '置顶会话'
  const status = pinned ? '已置顶' : '未置顶'

  return (
    <div className="demo-stack">
      <output>项目周报 · {status}</output>
      <div className="demo-row">
        <Dialog
          title={action}
          trigger={<Button>{action}</Button>}
          open={confirming}
          onOpenChange={setConfirming}
        >
          <div className="ha-dialog-body">
            <p>{pinned ? '将「项目周报」移回原来的位置？' : '将「项目周报」固定在会话列表顶部？'}</p>
            <Button
              onClick={() => {
                setPinned(!pinned)
                setConfirming(false)
              }}
            >
              确认
            </Button>
          </div>
        </Dialog>
        <Dialog side="right" title="会话详情" trigger={<Button variant="outline">会话详情</Button>}>
          <div className="ha-dialog-body">
            <strong>项目周报</strong>
            <p>每周五整理本周进展和下周计划。</p>
            <p>当前状态 · {status}</p>
          </div>
        </Dialog>
        <Popover
          label="置顶说明"
          trigger={<Button variant="ghost">置顶说明</Button>}
          open={helpOpen}
          onOpenChange={setHelpOpen}
        >
          <p className="demo-stack">置顶后，会话会保留在列表顶部。本次操作仅在预览中生效。</p>
        </Popover>
      </div>
    </div>
  )
}
