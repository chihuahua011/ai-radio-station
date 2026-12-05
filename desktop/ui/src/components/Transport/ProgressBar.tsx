import { useEffect, useState } from 'react'
import styles from './ProgressBar.module.scss'

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

interface Props {
  progress: { positionMs: number; durationMs: number }
  running: boolean
}

/** Counts forward between the engine's position reports. */
export function ProgressBar({ progress, running }: Props) {
  const [position, setPosition] = useState(progress.positionMs)

  useEffect(() => setPosition(progress.positionMs), [progress])

  useEffect(() => {
    if (!running) return
    let last = Date.now()
    const timer = setInterval(() => {
      const now = Date.now()
      const elapsed = now - last
      last = now
      setPosition(p => Math.min(progress.durationMs, p + elapsed))
    }, 500)
    return () => clearInterval(timer)
  }, [running, progress.durationMs])

  return (
    <>
      <progress
        className={styles.bar}
        max={1}
        value={progress.durationMs ? position / progress.durationMs : 0}
        aria-label="Song progress"
      />
      <div className={styles.times}>
        <span>{clock(position)}</span>
        <span>{clock(progress.durationMs)}</span>
      </div>
    </>
  )
}
