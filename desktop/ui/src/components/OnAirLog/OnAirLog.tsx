import type { LogEntry } from '../../hooks/useStation'
import { useStickToBottom } from '../../hooks/useStickToBottom'
import styles from './OnAirLog.module.scss'

const timeOfDay = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function Stamp({ time }: { time: Date }) {
  return <time className={styles.time} dateTime={time.toISOString()}>{timeOfDay.format(time)}</time>
}

export function OnAirLog({ entries, hidden }: { entries: LogEntry[]; hidden: boolean }) {
  const scroll = useStickToBottom<HTMLOListElement>(entries)

  return (
    <ol className={styles.log} hidden={hidden} {...scroll}>
      {entries.length === 0 && <li className={styles.line}>What your host says will show up here.</li>}
      {entries.map(entry => entry.host ? (
        <li key={entry.id} className={styles.spoken}>
          <div className={styles.byline}>
            <b>{entry.host}</b>
            <Stamp time={entry.time} />
          </div>
          {entry.text}
        </li>
      ) : (
        <li key={entry.id} className={`${styles.line} ${styles[entry.level] ?? ''}`}>
          <Stamp time={entry.time} />
          <span>{entry.text}</span>
        </li>
      ))}
    </ol>
  )
}
