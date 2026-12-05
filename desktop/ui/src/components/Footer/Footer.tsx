import type { Station } from '../../hooks/useStation'
import styles from './Footer.module.scss'

export function Footer({ station }: { station: Station }) {
  const { info, phase, refresh } = station
  const choose = async () => {
    await window.radio.chooseFolder()
    await refresh()
  }

  return (
    <footer className={styles.footer}>
      <button className={styles.link} disabled={phase !== 'off'} onClick={choose}>
        {info.folder ? 'Change station folder' : 'Choose station folder'}
      </button>
      <button className={styles.link} disabled={!info.folder} onClick={() => window.radio.editShow()}>
        Edit show.yaml
      </button>
    </footer>
  )
}
