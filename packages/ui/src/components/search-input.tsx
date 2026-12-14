import type { ComponentProps } from 'react'
import { Search } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupInput } from './input-group.js'

/** Forward refs and keyboard handlers to the search field, not its surrounding group. */
export function SearchInput({
  groupClassName,
  ...input
}: Omit<ComponentProps<typeof InputGroupInput>, 'type'> & {
  'aria-label': string
  groupClassName?: string
}) {
  return (
    <InputGroup className={groupClassName}>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput {...input} type="search" />
    </InputGroup>
  )
}
