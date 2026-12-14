import type { ComponentProps, ReactNode } from 'react'
import { Label } from './label.js'

/** Keep native checkbox and form semantics while making the entire label clickable. */
export function CheckboxField({
  label,
  labelClassName,
  ...input
}: Omit<ComponentProps<'input'>, 'type' | 'children'> & {
  label: ReactNode
  labelClassName?: string
}) {
  return (
    <Label className={labelClassName}>
      <input {...input} type="checkbox" />
      {label}
    </Label>
  )
}
