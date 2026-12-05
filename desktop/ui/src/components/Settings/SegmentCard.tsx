import type { Segment } from '../../types'
import { AreaField, NumberField, SelectField, TextField } from './Field'
import { Section } from './Section'
import { ToolFields } from './ToolFields'
import { put } from './useDraft'
import styles from './Settings.module.scss'

const TRIGGERS: Array<[string, string]> = [
  ['show_start', 'When the show starts'],
  ['before_song', 'Before songs'],
  ['after_song', 'After songs'],
  ['interval_minutes', 'On a timer'],
  ['group_transition', 'Between genre blocks'],
  ['show_end', 'When the show ends'],
]

interface Props {
  segment: Segment
  hostName: string
  open: boolean
  onToggle: (open: boolean) => void
  onEdit: (change: (segment: Segment) => void) => void
  onRemove: () => void
}

export function SegmentCard({ segment, hostName, open, onToggle, onEdit, onRemove }: Props) {
  const set = <K extends keyof Segment>(key: K) => (value: Segment[K] | undefined) => onEdit(s => put(s, key, value))
  const bySongs = segment.trigger === 'before_song' || segment.trigger === 'after_song'

  return (
    <Section card title={segment.id ? segment.id.replaceAll('_', ' ') : 'New segment'} open={open} onToggle={onToggle}>
      <TextField label="Name" value={segment.id} onChange={v => set('id')(v ?? '')} />
      <SelectField label="Plays" value={segment.trigger} options={TRIGGERS}
        onChange={v => set('trigger')(v as Segment['trigger'])} />
      {bySongs && <NumberField label="Every how many songs" hint="1" value={segment.interval} onChange={set('interval')} />}
      {segment.trigger === 'interval_minutes' && (
        <NumberField label="Every how many minutes" value={segment.interval_minutes} onChange={set('interval_minutes')} />
      )}
      <AreaField label="Instructions for the host" value={segment.prompt} onChange={v => set('prompt')(v ?? '')} />
      <TextField label="Different host name" hint={hostName} optional value={segment.host} onChange={set('host')} />
      <TextField label="Different voice ID" hint="Same as the station" optional value={segment.voice_id} onChange={set('voice_id')} />
      <ToolFields tools={segment.tools ?? []} onChange={tools => set('tools')(tools.length ? tools : undefined)} />
      <button type="button" className={styles.remove} onClick={onRemove}>Remove segment</button>
    </Section>
  )
}
