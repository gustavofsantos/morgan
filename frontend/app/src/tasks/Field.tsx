import { useRef } from 'react'

interface Props {
  label: string
  value: string
  /** Only digits. */
  numeric?: boolean
  /** A field that was just added takes the focus, its text selected. */
  fresh?: boolean
  onDone: (value: string) => void
  onCancel: () => void
}

/** A one-line field written in place: Enter or leaving it keeps what was written, Esc gives up. */
export function Field({ label, value, numeric = false, fresh = false, onDone, onCancel }: Props) {
  const cancelled = useRef(false)
  return (
    <input className="column-input" aria-label={label} autoFocus={fresh} defaultValue={value} maxLength={40}
      inputMode={numeric ? 'numeric' : undefined} placeholder={numeric ? 'No limit' : undefined}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => { if (numeric) event.currentTarget.value = event.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
      onBlur={(event) => { if (!cancelled.current) onDone(event.currentTarget.value) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          cancelled.current = true
          onCancel()
        }
      }} />
  )
}
