import type { Playlist, ShowConfig } from '../../types'
import { NumberField, TextField } from './Field'
import { put, type Update } from './useDraft'
import styles from './Settings.module.scss'

// Accept a pasted Spotify link or URI and keep only the ID
const playlistId = (text: string) => text.match(/playlist[/:]([A-Za-z0-9]+)/)?.[1] ?? text

export function MusicSection({ spotify, update }: { spotify: ShowConfig['spotify']; update: Update }) {
  if (spotify.groups?.length) {
    return (
      <>
        <p className={styles.note}>This station uses genre blocks. Edit their playlists in show.yaml.</p>
        <NumberField label="Songs per block" value={spotify.transition_after_songs}
          onChange={v => update(d => put(d.spotify, 'transition_after_songs', v))} />
        <NumberField label="Minutes per block" value={spotify.transition_after_minutes}
          onChange={v => update(d => put(d.spotify, 'transition_after_minutes', v))} />
      </>
    )
  }

  const edit = (index: number, key: keyof Playlist, value: string) =>
    update(d => { (d.spotify.playlists![index] as Playlist)[key] = value })

  return (
    <>
      {(spotify.playlists ?? []).map((playlist, i) => (
        <div key={i} className={styles.playlist}>
          <TextField label="Name" value={(playlist as Playlist).name} onChange={v => edit(i, 'name', v ?? '')} />
          <TextField label="Playlist link or ID" value={playlist.id} onChange={v => edit(i, 'id', playlistId(v ?? ''))} />
          <button type="button" className={styles.remove}
            onClick={() => update(d => { d.spotify.playlists!.splice(i, 1) })}>
            Remove playlist
          </button>
        </div>
      ))}
      <button type="button" className={styles.add}
        onClick={() => update(d => { (d.spotify.playlists ??= []).push({ id: '', name: '' }) })}>
        Add playlist
      </button>
    </>
  )
}
