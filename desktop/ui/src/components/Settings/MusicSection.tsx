import { useState } from 'react'
import type { Playlist, ShowConfig } from '../../types'
import { NumberField, SelectField, TextField } from './Field'
import { newGroup, setGrouped, type Group } from './musicMode'
import { PlaylistList } from './PlaylistList'
import { Section } from './Section'
import { put, type Update } from './useDraft'
import styles from './Settings.module.scss'

interface Props {
  spotify: ShowConfig['spotify']
  announced: boolean // is there a segment for the change between blocks?
  update: Update
}

export function MusicSection({ spotify, announced, update }: Props) {
  const grouped = Boolean(spotify.groups?.length)

  return (
    <>
      <SelectField
        label="How music plays"
        value={grouped ? 'groups' : 'flat'}
        options={[['flat', 'One mix of all playlists'], ['groups', 'Genre blocks that take turns']]}
        onChange={mode => update(d => setGrouped(d.spotify, mode === 'groups'))}
      />
      {grouped
        ? <Blocks spotify={spotify} announced={announced} update={update} />
        : <PlaylistList
            playlists={(spotify.playlists ?? []) as Playlist[]}
            onEdit={change => update(d => change((d.spotify.playlists ??= []) as Playlist[]))}
          />}
    </>
  )
}

function Blocks({ spotify, announced, update }: Props) {
  const [open, setOpen] = useState(new Set<string>())
  const groups = spotify.groups!
  const toggle = (id: string, isOpen: boolean) => setOpen(current => {
    const next = new Set(current)
    next[isOpen ? 'add' : 'delete'](id)
    return next
  })
  const edit = (index: number, change: (group: Group) => void) => update(d => change(d.spotify.groups![index]))
  const endless = groups.length > 1
    && spotify.transition_after_songs === undefined && spotify.transition_after_minutes === undefined
    && groups.some(g => g.transition_after_songs === undefined && g.transition_after_minutes === undefined)

  const add = () => {
    const group = newGroup(`Block ${groups.length + 1}`, [{ id: '', name: '' }])
    update(d => { d.spotify.groups!.push(group) })
    toggle(group.id, true)
  }

  return (
    <>
      <p className={styles.note}>Blocks play in random order. A block ends at whichever limit it reaches first.</p>
      <NumberField label="Songs per block (default)" value={spotify.transition_after_songs}
        onChange={v => update(d => put(d.spotify, 'transition_after_songs', v))} />
      <NumberField label="Minutes per block (default)" value={spotify.transition_after_minutes}
        onChange={v => update(d => put(d.spotify, 'transition_after_minutes', v))} />
      {endless && <p className={styles.warning}>A block with no song or minute limit never ends on its own.</p>}
      {!announced && (
        <p className={styles.note}>To have the host announce each change, add a segment that plays "Between genre blocks".</p>
      )}

      {groups.map((group, i) => (
        <Section card key={group.id} title={group.name || 'Unnamed block'}
          open={open.has(group.id)} onToggle={isOpen => toggle(group.id, isOpen)}>
          <TextField label="Block name" value={group.name} onChange={v => edit(i, g => { g.name = v ?? '' })} />
          <NumberField label="Songs in this block" hint="Use the default" value={group.transition_after_songs}
            onChange={v => edit(i, g => put(g, 'transition_after_songs', v))} />
          <NumberField label="Minutes for this block" hint="Use the default" value={group.transition_after_minutes}
            onChange={v => edit(i, g => put(g, 'transition_after_minutes', v))} />
          <PlaylistList playlists={group.playlists} onEdit={change => edit(i, g => change(g.playlists))} />
          {groups.length > 1 && (
            <button type="button" className={styles.remove} onClick={() => update(d => { d.spotify.groups!.splice(i, 1) })}>
              Remove block
            </button>
          )}
        </Section>
      ))}
      <button type="button" className={styles.add} onClick={add}>Add block</button>
    </>
  )
}
