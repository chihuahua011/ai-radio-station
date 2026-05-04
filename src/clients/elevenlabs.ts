import { ElevenLabsClient as SDK } from '@elevenlabs/elevenlabs-js'
import { tmpdir } from 'os'
import { join } from 'path'
import { unlink } from 'fs/promises'

export class ElevenLabsClient {
  private client: SDK

  constructor(apiKey: string) {
    this.client = new SDK({ apiKey })
  }

  async synthesize(
    text: string,
    voiceId: string,
    modelId: string,
    languageCode?: string
  ): Promise<string | null> {
    try {
      const stream = await this.client.textToSpeech.convert(voiceId, {
        text,
        modelId,
        outputFormat: 'mp3_44100_128',
        // languageCode helps multilingual models stay in the right language
        ...(languageCode && languageCode !== 'en' ? { languageCode } : {}),
      })

      const chunks: Uint8Array[] = []
      for await (const chunk of stream) {
        chunks.push(chunk)
      }

      const buffer = Buffer.concat(chunks)
      const filePath = join(tmpdir(), `radio-tts-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`)
      await Bun.write(filePath, buffer)

      return filePath
    } catch (err) {
      const msg = (err as Error).message ?? ''
      if (msg.includes('402') || msg.toLowerCase().includes('quota')) {
        console.error('[ElevenLabs] Quota exceeded — skipping TTS segment')
      } else {
        console.error('[ElevenLabs] TTS failed:', msg)
      }
      return null
    }
  }

  async cleanup(filePath: string): Promise<void> {
    try {
      await unlink(filePath)
    } catch {
      // Ignore cleanup errors
    }
  }
}
