import type { ShowConfig } from '../../types'
import { SelectField, TextField } from './Field'
import type { Update } from './useDraft'

const PROVIDERS: Array<[string, string]> = [['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google'], ['deepseek', 'DeepSeek']]

export function VoiceSection({ config, update }: { config: ShowConfig; update: Update }) {
  const { ai, elevenlabs } = config
  return (
    <>
      <SelectField label="AI provider" value={ai.provider} options={PROVIDERS}
        onChange={v => update(d => { d.ai.provider = v as ShowConfig['ai']['provider'] })} />
      <TextField label="AI model" value={ai.model} onChange={v => update(d => { d.ai.model = v ?? '' })} />
      <TextField label="ElevenLabs voice ID" value={elevenlabs.voice_id}
        onChange={v => update(d => { d.elevenlabs.voice_id = v ?? '' })} />
      <TextField label="ElevenLabs model" value={elevenlabs.model_id}
        onChange={v => update(d => { d.elevenlabs.model_id = v ?? '' })} />
    </>
  )
}
