import type { Station } from '../../hooks/useStation'
import styles from './NowPlaying.module.scss'

/** The highway sign, the "next" exit tab under it and the on-air banner. */
export function NowPlaying({ station }: { station: Station }) {
  const { info, track, next, mic } = station
  const title = track?.name ?? info.show?.name ?? 'AI Radio'
  const artist = track?.artists.join(', ') ?? (info.show ? `Hosted by ${info.show.host}` : 'Set up your station')

  return (
    <>
      <section className={styles.sign} aria-live="polite">
        {track?.image && <img className={styles.art} src={track.image} alt="" />}
        <div className={styles.text}>
          <p className={styles.title}>{title}</p>
          <p className={styles.artist}>{artist}</p>
        </div>
      </section>
      {next && <p className={styles.exit}>Next: {next.name} by {next.artist}</p>}
      {mic && <p className={styles.mic}>{mic}</p>}
    </>
  )
}
