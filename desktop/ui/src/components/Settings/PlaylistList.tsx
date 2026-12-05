import type { Playlist } from '../../types'
import { TextField } from './Field'
import styles from './Settings.module.scss'

// Accept a pasted Spotify link or URI and keep only the ID
const playlistId = (text: string) => text.match(/playlist[/:]([A-Za-z0-9]+)/)?.[1] ?? text

interface Props {
  playlists: Playlist[]
  /** Changes the list this editor shows. */
  onEdit: (change: (playlists: Playlist[]) => void) => void
}

export function PlaylistList({ playlists, onEdit }: Props) {
  return (
    <>
      {playlists.map((playlist, i) => (
        <div key={i} className={styles.playlist}>
          <TextField label="Playlist name" value={playlist.name} onChange={v => onEdit(list => { list[i].name = v ?? '' })} />
          <TextField label="Playlist link or ID" value={playlist.id} onChange={v => onEdit(list => { list[i].id = playlistId(v ?? '') })} />
          <button type="button" className={styles.remove} onClick={() => onEdit(list => { list.splice(i, 1) })}>
            Remove playlist
          </button>
        </div>
      ))}
      <button type="button" className={styles.add} onClick={() => onEdit(list => { list.push({ id: '', name: '' }) })}>
        Add playlist
      </button>
    </>
  )
}
