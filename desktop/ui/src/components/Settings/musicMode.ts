import type { Playlist, ShowConfig } from '../../types'

type Spotify = ShowConfig['spotify']
export type Group = NonNullable<Spotify['groups']>[number]

export const newGroup = (name: string, playlists: Playlist[] = []): Group =>
  ({ id: `block-${crypto.randomUUID().slice(0, 8)}`, name, playlists: playlists as Group['playlists'] })

/** Swaps between flat playlists and genre blocks, setting the other one aside. */
export function setGrouped(spotify: Spotify, grouped: boolean) {
  if (grouped === Boolean(spotify.groups?.length)) return

  if (grouped) {
    // First time: start with one block holding the current playlists
    spotify.groups = spotify.saved_groups ?? [newGroup('Block 1', structuredClone(spotify.playlists ?? []))]
    spotify.saved_playlists = spotify.playlists
    delete spotify.saved_groups
    delete spotify.playlists
  } else {
    const fromBlocks = new Map(spotify.groups!.flatMap(g => g.playlists).map(p => [p.id, { ...p }]))
    spotify.playlists = spotify.saved_playlists ?? [...fromBlocks.values()]
    spotify.saved_groups = spotify.groups
    delete spotify.saved_playlists
    delete spotify.groups
  }
}
