import type { Station } from '../../hooks/useStation'
import { ProgressBar } from './ProgressBar'
import styles from './Transport.module.scss'

export function Transport({ station }: { station: Station }) {
  const { phase, paused, speaking, progress } = station
  const disabled = phase !== 'live' || speaking
  const send = window.radio.command

  return (
    <div>
      <ProgressBar progress={progress} running={phase === 'live' && !paused && !speaking} />
      <div className={styles.buttons}>
        <button disabled={disabled} onClick={() => send('restart')} title="Start this song again">Restart</button>
        <button disabled={disabled} onClick={() => send('togglePause')} className="primary">{paused ? 'Resume' : 'Pause'}</button>
        <button disabled={disabled} onClick={() => send('skip')} title="Next song, no host break">Skip</button>
        <button disabled={disabled} onClick={() => send('advance')} title="Next song with a host break">DJ break</button>
      </div>
    </div>
  )
}
