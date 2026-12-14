import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/select.js'

/** Text-only choices in forms and filters. Pair the trigger with a label or name it directly. */
export function OptionSelect<Value extends string>({
  items,
  value,
  onValueChange,
  disabled,
  placeholder,
  contentClassName,
  ...trigger
}: {
  items: readonly { value: Value; label: string }[]
  value: Value | null
  onValueChange: (value: Value) => void
  disabled?: boolean
  placeholder?: string
  contentClassName?: string
} & ({ id: string } | { 'aria-label': string })) {
  return (
    <Select<Value>
      items={items}
      value={value}
      disabled={disabled}
      modal={false}
      onValueChange={(next) => {
        // An empty string is a valid choice for filters such as "All workspaces".
        if (next !== null) onValueChange(next)
      }}
    >
      <SelectTrigger {...trigger} className="w-full">
        <SelectValue className="ha-option-value" placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className={contentClassName}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
