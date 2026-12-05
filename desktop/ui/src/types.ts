/** What passes between the window and the engine (see src/headless.ts). */
import type { ShowConfig } from '../../../src/config'

export type { ShowConfig }
export type Segment = ShowConfig['segments'][number]
export type Playlist = { id: string; name?: string }

export interface Track {
  name: string
  artist: string
  artists: string[]
  duration_ms: number
  image?: string
}

export interface Info {
  folder?: string | null
  running?: boolean
  needsAuth?: boolean
  problems?: string[]
  show?: { name: string; host: string } | null
  playlists?: Playlist[]
  groups?: Array<{ id: string; name: string }>
  segments?: Array<{ id: string; host: string }>
}

export type LogLevel = 'dim' | 'info' | 'success' | 'warn' | 'error'

export type StationMessage =
  | { type: 'ready' | 'pause' | 'resume' | 'closing' | 'stopped' }
  | { type: 'track'; track: Track; next: Track | null }
  | { type: 'queue'; next: Track | null }
  | { type: 'progress'; positionMs: number; durationMs: number }
  | { type: 'group'; id: string }
  | { type: 'segment:start'; id: string; host: string }
  | { type: 'segment:done'; id: string; host: string; text: string }
  | { type: 'segment:end'; id: string }
  | { type: 'log'; level: LogLevel; text: string }
  | { type: 'fatal'; text: string }

export type ConfigReply = { type: 'config'; config: ShowConfig } | { type: 'fatal'; text: string }
export type SaveReply = { type: 'saved'; problems: string[] } | { type: 'fatal'; text: string }

export type Command = 'togglePause' | 'skip' | 'advance' | 'restart' | 'playlist' | 'group' | 'segment' | 'stop'

declare global {
  interface Window {
    radio: {
      info(): Promise<Info>
      chooseFolder(): Promise<void>
      editShow(): Promise<void>
      connectSpotify(): Promise<void>
      start(): Promise<void>
      getConfig(): Promise<ConfigReply>
      saveConfig(config: ShowConfig): Promise<SaveReply>
      command(name: Command, id?: string): void
      onMessage(handler: (message: StationMessage) => void): () => void
    }
  }
}
