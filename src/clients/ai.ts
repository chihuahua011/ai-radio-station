import { generateText } from 'ai'
import type { LanguageModel } from 'ai'
import type { SegmentContext, ShowConfig } from '../config.js'
import { buildDefaultSystemPrompt } from '../config.js'

export class AIClient {
  private model: LanguageModel | null = null
  private providerName: string
  private modelId: string

  constructor(providerName: string, modelId: string) {
    this.providerName = providerName
    this.modelId = modelId
  }

  private async getModel(): Promise<LanguageModel> {
    if (this.model) return this.model

    switch (this.providerName) {
      case 'anthropic': {
        const { createAnthropic } = await import('@ai-sdk/anthropic')
        this.model = createAnthropic()(this.modelId)
        break
      }
      case 'openai': {
        const { createOpenAI } = await import('@ai-sdk/openai')
        this.model = createOpenAI()(this.modelId)
        break
      }
      case 'google': {
        const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
        this.model = createGoogleGenerativeAI()(this.modelId)
        break
      }
      case 'deepseek': {
        const { createOpenAI } = await import('@ai-sdk/openai')
        const deepseek = createOpenAI({
          baseURL: 'https://api.deepseek.com',
          apiKey: process.env.DEEPSEEK_API_KEY,
        })
        this.model = deepseek.chat(this.modelId)
        break
      }
      default:
        throw new Error(
          `Unknown AI provider "${this.providerName}". Supported: anthropic, openai, google`
        )
    }

    return this.model!
  }

  async generateSegmentText(
    prompt: string,
    config: ShowConfig,
    context: SegmentContext
  ): Promise<string | null> {
    try {
      const model = await this.getModel()
      const systemPrompt = config.show.system_prompt ?? buildDefaultSystemPrompt(config)

      const contextBlock = buildContextBlock(context)
      const fullPrompt = `${prompt}\n\n${contextBlock}`

      const { text } = await generateText({
        model,
        system: systemPrompt,
        prompt: fullPrompt,
        maxTokens: 400,
        abortSignal: AbortSignal.timeout(15_000),
      })

      return text.trim() || null
    } catch (err) {
      if ((err as Error).name === 'AbortError' || (err as Error).name === 'TimeoutError') {
        console.error('[AI] Generation timed out after 15s — skipping segment')
      } else {
        console.error('[AI] Generation failed:', (err as Error).message)
      }
      return null
    }
  }
}

function buildContextBlock(context: SegmentContext): string {
  const lines = [
    `[Context for this segment]`,
    `Show: ${context.show.name} hosted by ${context.show.host}`,
    `Tone: ${context.show.tone}`,
    `Style: ${context.show.style}`,
    `Time of day: ${context.timeOfDay}`,
  ]

  if (context.currentTrack) {
    lines.push(
      `${context.trackIsUpcoming ? 'Upcoming track (about to play, not heard yet)' : 'Current track'}: "${context.currentTrack.name}" by ${context.currentTrack.artist} (from ${context.currentTrack.album})`
    )
  }

  if (context.nextTrack) {
    lines.push(`${context.trackIsUpcoming ? 'Track after that (do not announce yet)' : 'Next track'}: "${context.nextTrack.name}" by ${context.nextTrack.artist}`)
  }

  if (context.recentSegments.length > 0) {
    lines.push(
      `Recent segments (avoid repeating these themes):`,
      ...context.recentSegments.slice(-3).map(s => `  - [${s.id}]: ${s.text.slice(0, 80)}...`)
    )
  }

  return lines.join('\n')
}