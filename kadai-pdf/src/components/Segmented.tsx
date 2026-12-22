import { useId } from 'react'

interface Props<T extends string> {
  legend: string
  value: T
  options: { value: T; label: string; note?: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}

export function Segmented<T extends string>({ legend, value, options, disabled, onChange }: Props<T>) {
  const name = useId()
  return (
    <fieldset className="segmented" disabled={disabled}>
      <legend>{legend}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>
              {o.label}
              {o.note && <small>{o.note}</small>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
