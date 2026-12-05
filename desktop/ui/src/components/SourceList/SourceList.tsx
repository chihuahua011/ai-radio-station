import type { Command } from '../../types'
import styles from './SourceList.module.scss'

interface Item {
  command: Command
  id: string
  label: string
  detail?: string
}

interface Props {
  items: Item[]
  active: string | null
  disabled: boolean
  onPlay: (command: Command, id: string) => void
}

/** The playlist, genre block and segment buttons. */
export function SourceList({ items, active, disabled, onPlay }: Props) {
  return (
    <div className={styles.list}>
      {items.map(item => (
        <button
          key={item.id}
          className={`${styles.item} ${active === `${item.command}:${item.id}` ? styles.active : ''}`}
          disabled={disabled}
          onClick={() => onPlay(item.command, item.id)}
        >
          <span>{item.label}</span>
          <small className={styles.detail}>{item.detail}</small>
        </button>
      ))}
    </div>
  )
}
