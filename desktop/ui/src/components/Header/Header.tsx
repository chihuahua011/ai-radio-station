import type { Station } from '../../hooks/useStation'
import styles from './Header.module.scss'

export function Header({ station, onSettings }: { station: Station; onSettings: () => void }) {
  const { info, phase, paused } = station
  const status = { off: 'Off air', starting: 'Warming up', live: paused ? 'Paused' : 'On air', closing: 'Signing off' }[phase]

  return (
    <header className={styles.header}>
      <h1 className={styles.name}>{info.show?.name ?? 'AI Radio'}</h1>
      <span className={phase === 'live' && !paused ? styles.live : styles.status}>{status}</span>
      {phase !== 'off' && (
        <button className={styles.button} disabled={phase === 'closing'} onClick={station.stop}>End show</button>
      )}
      <button
        className={styles.button}
        disabled={!info.folder || phase === 'starting' || phase === 'closing'}
        onClick={onSettings}
      >
        Settings
      </button>
    </header>
  )
}
