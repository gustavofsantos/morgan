import { Select as BaseSelect } from '@base-ui/react/select'
import { useMemo } from 'react'

import { CaretDownIcon, CheckIcon } from './icons'

export interface SelectOption<T extends string> {
  id: T
  label: string
}

interface Props<T extends string> {
  /** What the control is for: its accessible name, also the menu's. */
  label: string
  value: T
  options: readonly SelectOption<T>[]
  onChange: (value: T) => void
}

/** One choice from a short list, drawn in Morgan's style. Base UI brings the keyboard and the ARIA; we bring the look. */
export function Select<T extends string>({ label, value, options, onChange }: Props<T>) {
  const items = useMemo(() => options.map((option) => ({ value: option.id, label: option.label })), [options])
  return (
    <BaseSelect.Root items={items} value={value} onValueChange={(next) => onChange(next as T)}>
      <BaseSelect.Trigger aria-label={label} className="select-trigger">
        <BaseSelect.Value className="select-value" />
        <BaseSelect.Icon className="select-caret"><CaretDownIcon /></BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="select-positioner" side="bottom" align="start" sideOffset={6} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="select-popup" aria-label={label}>
            {options.map((option) => (
              <BaseSelect.Item key={option.id} value={option.id} className="select-item">
                <BaseSelect.ItemIndicator className="select-check"><CheckIcon /></BaseSelect.ItemIndicator>
                <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
