import { useState } from 'react'
import { Button, Dialog, DialogBody } from '@lohu/ui'

export default function DialogExample() {
  const [pinned, setPinned] = useState(false)
  const [open, setOpen] = useState(false)
  const action = pinned ? '取消置顶' : '置顶会话'
  return (
    <div className="demo-stack">
      <output>项目周报 · {pinned ? '已置顶' : '未置顶'}</output>
      <div className="demo-row">
        <Dialog title={action} trigger={<Button>{action}</Button>} open={open} onOpenChange={setOpen}>
          <DialogBody>
            <p>{pinned ? '将「项目周报」移回原来的位置？' : '将「项目周报」固定在会话列表顶部？'}</p>
            <Button
              onClick={() => {
                setPinned(!pinned)
                setOpen(false)
              }}
            >
              确认
            </Button>
          </DialogBody>
        </Dialog>
      </div>
    </div>
  )
}
