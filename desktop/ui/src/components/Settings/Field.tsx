import styles from './Field.module.scss'

interface Base {
  label: string
  hint?: string
}

interface TextProps extends Base {
  value: string | number | undefined
  /** Gets undefined when an optional field is cleared, which removes it from the file. */
  onChange: (value: string | undefined) => void
  optional?: boolean
  type?: 'text' | 'number'
}

const emptied = (value: string, optional?: boolean) => value === '' && optional ? undefined : value

export function TextField({ label, hint, value, onChange, optional, type = 'text' }: TextProps) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input type={type} placeholder={hint} value={value ?? ''} onChange={e => onChange(emptied(e.target.value, optional))} />
    </label>
  )
}

export function NumberField({ value, onChange, ...rest }: Base & { value: number | undefined; onChange: (value: number | undefined) => void }) {
  return (
    <TextField
      {...rest}
      type="number"
      optional
      value={value}
      onChange={text => onChange(text === undefined ? undefined : Number(text))}
    />
  )
}

export function AreaField({ label, hint, value, onChange, optional }: TextProps) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <textarea rows={4} placeholder={hint} value={value ?? ''} onChange={e => onChange(emptied(e.target.value, optional))} />
    </label>
  )
}

export function SelectField({ label, value, options, onChange }: Base & {
  value: string | undefined
  options: Array<[string, string]>
  onChange: (value: string) => void
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <select value={value ?? options[0][0]} onChange={e => onChange(e.target.value)}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  )
}

export function CheckField({ label, checked, onChange }: Base & { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}
