import type { ShowConfig } from '../../types'
import { AreaField, CheckField, NumberField, SelectField, TextField } from './Field'
import { put, type Update } from './useDraft'

type Show = ShowConfig['show']

export function StationSection({ show, update }: { show: Show; update: Update }) {
  const set = <K extends keyof Show>(key: K) => (value: Show[K] | undefined) => update(d => put(d.show, key, value))

  return (
    <>
      <TextField label="Station name" value={show.name} onChange={set('name')} />
      <TextField label="Host name" value={show.host} onChange={set('host')} />
      <TextField label="Tone" value={show.tone} onChange={set('tone')} />
      <TextField label="Style" value={show.style} onChange={set('style')} />
      <TextField label="Weather location" optional value={show.location} onChange={set('location')} />
      <TextField label="News feed address (RSS)" optional value={show.news_feed} onChange={set('news_feed')} />
      <SelectField
        label="During timed breaks"
        value={show.segment_audio}
        options={[['pause', 'Pause the music'], ['duck', 'Lower the music (needs librespot)']]}
        onChange={value => set('segment_audio')(value as Show['segment_audio'])}
      />
      <NumberField label="Lowered volume (0 to 100)" hint="15" value={show.duck_volume} onChange={set('duck_volume')} />
      <CheckField
        label="Resume if paused from Spotify"
        checked={Boolean(show.ignore_external_pause)}
        onChange={on => set('ignore_external_pause')(on || undefined)}
      />
      <AreaField
        label="Custom host instructions"
        hint="Leave empty to build them from the fields above"
        optional
        value={show.system_prompt}
        onChange={set('system_prompt')}
      />
      <TextField
        label="Own playback device name (needs librespot)"
        optional
        value={show.connect_device_name}
        onChange={set('connect_device_name')}
      />
    </>
  )
}
