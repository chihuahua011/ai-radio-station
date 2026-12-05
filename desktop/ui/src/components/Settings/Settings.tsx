import { useEffect, useState, type FormEvent } from 'react'
import type { Segment } from '../../types'
import { MusicSection } from './MusicSection'
import { Section } from './Section'
import { SegmentCard } from './SegmentCard'
import { StationSection } from './StationSection'
import { useDraft } from './useDraft'
import { VoiceSection } from './VoiceSection'
import styles from './Settings.module.scss'

// Remembered while the app is open
const openSections = new Set(['Station'])

let cardCount = 0
const newKey = () => `card-${++cardCount}`

/** Edits a copy of show.yaml; nothing changes until "Save changes". */
export function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { draft, setDraft, update } = useDraft()
  const [saved, setSaved] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(() => new Set(openSections))
  // A stable key per segment card, so cards keep their open state while being edited
  const [keys, setKeys] = useState<string[]>([])
  const changed = draft !== null && JSON.stringify(draft) !== saved

  useEffect(() => {
    void window.radio.getConfig().then(reply => {
      if (reply.type !== 'config') return setError(reply.text)
      const config = reply.config
      config.show ??= {} as typeof config.show
      config.ai ??= {} as typeof config.ai
      config.elevenlabs ??= {} as typeof config.elevenlabs
      config.spotify ??= {}
      config.segments ??= []
      setDraft(config)
      setSaved(JSON.stringify(config))
      setKeys(config.segments.map(newKey))
    })
  }, [setDraft])

  const toggle = (id: string, isOpen: boolean, remember = false) => {
    if (remember) openSections[isOpen ? 'add' : 'delete'](id)
    setOpen(current => {
      const next = new Set(current)
      next[isOpen ? 'add' : 'delete'](id)
      return next
    })
  }
  const group = (title: string) => ({
    title,
    open: open.has(title),
    onToggle: (isOpen: boolean) => toggle(title, isOpen, true),
  })

  const addSegment = () => {
    const key = newKey()
    update(d => { d.segments.push({ id: '', trigger: 'interval_minutes', interval_minutes: 30, prompt: '' } as Segment) })
    setKeys(current => [...current, key])
    toggle(key, true)
  }
  const removeSegment = (index: number) => {
    update(d => { d.segments.splice(index, 1) })
    setKeys(current => current.filter((_, i) => i !== index))
  }

  const close = () => {
    if (changed && !confirm('Close without saving your changes?')) return
    onClose()
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!draft) return
    setSaving(true)
    const reply = await window.radio.saveConfig(draft)
    setSaving(false)
    if (reply.type !== 'saved') return setError(`Not saved. ${reply.text}`)
    setSaved(JSON.stringify(draft))
    setJustSaved(true)
    setError(reply.problems.length ? `Saved, but: ${reply.problems.join(' ')}` : '')
    onSaved()
  }

  return (
    <form className={styles.settings} onSubmit={save} noValidate>
      <h2 className={styles.heading}>Settings</h2>
      <div className={styles.fields}>
        {draft && (
          <>
            <Section {...group('Station')}><StationSection show={draft.show} update={update} /></Section>
            <Section {...group('Voice and AI')}><VoiceSection config={draft} update={update} /></Section>
            <Section {...group('Music')}><MusicSection
                spotify={draft.spotify}
                announced={draft.segments.some(s => s.trigger === 'group_transition')}
                update={update}
              /></Section>
            <Section {...group('Segments')}>
              {draft.segments.map((segment, i) => (
                <SegmentCard
                  key={keys[i]}
                  segment={segment}
                  hostName={draft.show.host}
                  open={open.has(keys[i])}
                  onToggle={isOpen => toggle(keys[i], isOpen)}
                  onEdit={change => update(d => change(d.segments[i]))}
                  onRemove={() => removeSegment(i)}
                />
              ))}
              <button type="button" className={styles.add} onClick={addSegment}>Add segment</button>
            </Section>
          </>
        )}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="button" onClick={close}>Close</button>
        <button type="submit" className="primary" disabled={!draft || saving}>
          {justSaved && !changed ? 'Saved' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}
