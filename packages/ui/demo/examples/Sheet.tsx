import { useContext } from 'react'
import { Button } from '#components/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '#components/sheet'
import { PortalTarget } from '#lib/portal-target'

const sides = [
  ['left', '左侧'],
  ['right', '右侧'],
  ['top', '顶部'],
  ['bottom', '底部'],
] as const

export default function SheetExample() {
  const portalContainer = useContext(PortalTarget)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        {sides.map(([side, label]) => (
          <Sheet key={side}>
            <SheetTrigger render={<Button variant="outline" size="sm" />}>{label}</SheetTrigger>
            <SheetContent side={side} portalContainer={portalContainer}>
              <SheetHeader>
                <SheetTitle>{label}抽屉</SheetTitle>
                <SheetDescription>点击遮罩或按 Esc 收起抽屉。</SheetDescription>
              </SheetHeader>
              <SheetFooter>
                <SheetClose render={<Button />}>关闭</SheetClose>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        ))}
      </div>
    </div>
  )
}
