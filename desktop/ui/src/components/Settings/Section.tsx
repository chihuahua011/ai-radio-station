import type { ReactNode } from 'react'
import styles from './Section.module.scss'

interface Props {
  title: string
  open: boolean
  onToggle: (open: boolean) => void
  card?: boolean
  children: ReactNode
}

/** A collapsible group. `card` is the smaller kind used for single segments. */
export function Section({ title, open, onToggle, card, children }: Props) {
  return (
    <details className={card ? styles.card : styles.section} open={open} onToggle={e => onToggle(e.currentTarget.open)}>
      <summary className={styles.title}>{title}</summary>
      {children}
    </details>
  )
}
