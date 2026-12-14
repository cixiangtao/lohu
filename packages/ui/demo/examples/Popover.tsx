import { useContext } from 'react'
import { Button } from '#components/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '#components/popover'
import { PortalTarget } from '#lib/portal-target'

const alignments = [
  ['start', '左对齐'],
  ['center', '居中'],
  ['end', '右对齐'],
] as const

export default function PopoverExample() {
  const portalContainer = useContext(PortalTarget)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        {alignments.map(([align, label]) => (
          <Popover key={align}>
            <PopoverTrigger render={<Button variant="outline" />}>{label}</PopoverTrigger>
            <PopoverContent align={align} portalContainer={portalContainer}>
              <PopoverHeader>
                <PopoverTitle>{label}浮层</PopoverTitle>
                <PopoverDescription>靠近屏幕边缘时，浮层会自动调整位置。</PopoverDescription>
              </PopoverHeader>
            </PopoverContent>
          </Popover>
        ))}
      </div>
    </div>
  )
}
