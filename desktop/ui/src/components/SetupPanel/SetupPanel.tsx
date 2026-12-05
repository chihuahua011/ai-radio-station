import { useState } from 'react'
import type { Station } from '../../hooks/useStation'
import styles from './SetupPanel.module.scss'

/** Shown while off air: what still needs fixing, and the start button. */
export function SetupPanel({ station }: { station: Station }) {
  const { info, refresh, start } = station
  const [connecting, setConnecting] = useState(false)
  const problems = info.folder ? info.problems ?? [] : ['Choose the folder that holds your show.yaml and .env files.']

  const connect = async () => {
    setConnecting(true)
    await window.radio.connectSpotify()
    setConnecting(false)
    await refresh()
  }

  return (
    <div className={styles.setup}>
      <ul className={styles.problems}>
        {info.folder !== undefined && problems.map(p => <li key={p}>{p}</li>)}
      </ul>
      {info.folder && info.needsAuth && (
        <button className={styles.button} disabled={connecting} onClick={connect}>
          {connecting ? 'Finish signing in in your browser' : 'Connect Spotify'}
        </button>
      )}
      <button
        className={`primary ${styles.button}`}
        disabled={!info.folder || problems.length > 0 || info.needsAuth !== false}
        onClick={start}
      >
        Start the show
      </button>
    </div>
  )
}
