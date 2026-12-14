import { useContext } from 'react'
import { Button } from '#components/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#components/dialog'
import { PortalTarget } from '#lib/portal-target'

export default function DialogExample() {
  const portalContainer = useContext(PortalTarget)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        {[true, false].map((showCloseButton) => (
          <Dialog key={String(showCloseButton)}>
            <DialogTrigger render={<Button variant={showCloseButton ? 'default' : 'outline'} />}>
              {showCloseButton ? '打开对话框' : '隐藏关闭图标'}
            </DialogTrigger>
            <DialogContent portalContainer={portalContainer} showCloseButton={showCloseButton}>
              <DialogHeader>
                <DialogTitle>确认对话框</DialogTitle>
                <DialogDescription>点击下方按钮或按 Esc 关闭对话框。</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
                <DialogClose render={<Button />}>确认</DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ))}
      </div>
    </div>
  )
}
