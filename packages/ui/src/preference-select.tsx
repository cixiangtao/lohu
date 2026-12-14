import { useId } from 'react'
import { Field, FieldContent, FieldDescription, FieldLabel } from './components/field.js'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/select.js'
import { parseHexColor, type ThemeAccent } from './theme.js'

export interface PreferenceOption<Value extends string> {
  value: Value
  label: string
  lang?: string
  swatch?: ThemeAccent
}

function AccentSwatch({ accent }: { accent: ThemeAccent }) {
  const custom = parseHexColor(accent)
  return (
    <span
      className="ha-accent-swatch"
      data-lohu-accent={custom ? undefined : accent}
      style={custom ? { backgroundColor: custom } : undefined}
      aria-hidden="true"
    />
  )
}

/** Keeps the menu within its enclosing dialog's focus boundary. */
export function PreferenceSelect<Value extends string>({
  label,
  description,
  orientation = 'horizontal',
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  description?: string
  orientation?: 'horizontal' | 'vertical'
  value: Value
  options: readonly PreferenceOption<Value>[]
  onChange: (value: Value) => void
  disabled?: boolean
}) {
  const id = useId()
  const labelId = id + '-label'
  const descriptionId = description ? id + '-description' : undefined
  const selected = options.find((option) => option.value === value)
  const heading = (
    <FieldLabel id={labelId} htmlFor={id}>
      {label}
    </FieldLabel>
  )
  return (
    <Field
      className={orientation === 'horizontal' ? 'ha-settings-preference' : 'gap-2'}
      orientation={orientation}
      data-disabled={disabled || undefined}
    >
      {description ? (
        <FieldContent>
          {heading}
          <FieldDescription id={descriptionId}>{description}</FieldDescription>
        </FieldContent>
      ) : (
        heading
      )}
      <Select
        items={options}
        modal={false}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next)
        }}
      >
        <SelectTrigger
          id={id}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className={orientation === 'horizontal' ? 'ha-settings-select' : 'ha-stacked-select'}
        >
          {selected?.swatch && <AccentSwatch accent={selected.swatch} />}
          <SelectValue lang={selected?.lang} />
        </SelectTrigger>
        <SelectContent className={orientation === 'vertical' ? 'ha-stacked-options' : undefined}>
          <SelectGroup>
            {options.map(({ value, label, lang, swatch }) => (
              <SelectItem key={value} value={value} lang={lang}>
                {swatch ? (
                  <span className="ha-accent-option">
                    <AccentSwatch accent={swatch} />
                    {label}
                  </span>
                ) : (
                  label
                )}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
