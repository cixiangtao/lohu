import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '#components/select'

const options = { first: '选项一', second: '选项二', third: '选项三' }

const variants = [
  { label: '默认选择框', size: 'default', disabled: false, value: null },
  { label: '小号选择框', size: 'sm', disabled: false, value: 'first' },
  { label: '禁用选择框', size: 'default', disabled: true, value: null },
] as const

export default function SelectExample() {
  return (
    <div className="demo-stack">
      {variants.map(({ label, size, disabled, value }) => (
        <Select key={label} items={options} defaultValue={value} disabled={disabled} modal={false}>
          <SelectTrigger aria-label={label} size={size} className="w-full">
            <SelectValue placeholder={disabled ? '已禁用' : '请选择'} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>可选</SelectLabel>
              <SelectItem value="first">{options.first}</SelectItem>
              <SelectItem value="second">{options.second}</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>禁用</SelectLabel>
              <SelectItem value="third" disabled>
                {options.third}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      ))}
    </div>
  )
}
