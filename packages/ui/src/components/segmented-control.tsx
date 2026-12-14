import type { ComponentProps, ReactNode } from 'react'
import { ToggleGroup, ToggleGroupItem } from './toggle-group.js'

// Base UI generates a value for empty strings. Prefix all keys so '' stays selectable.
const segmentKey = (value: string) => 'segment:' + value

/** A controlled choice that cannot be cleared by pressing the selected segment again. */
export function SegmentedControl<Value extends string>({
  items,
  value,
  onValueChange,
  ...group
}: Pick<ComponentProps<typeof ToggleGroup>, 'size' | 'variant' | 'spacing' | 'disabled'> & {
  'aria-label': string
  className?: string
  items: readonly { value: Value; label: ReactNode; disabled?: boolean }[]
  value: Value
  onValueChange: (value: Value) => void
}) {
  return (
    <ToggleGroup
      {...group}
      value={[segmentKey(value)]}
      onValueChange={([next]) => {
        const item = items.find((option) => segmentKey(option.value) === next)
        if (item && !item.disabled && item.value !== value) onValueChange(item.value)
      }}
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.value} value={segmentKey(item.value)} disabled={item.disabled}>
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
