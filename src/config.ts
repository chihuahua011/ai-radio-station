import { readFileSync } from 'fs'
import { parse } from 'yaml'

export type SegmentTrigger =
  | 'show_start'
  | 'show_end'
  | 'before_song'
  | 'after_song'
  | 'interval_minutes'
  | 'group_transition'

export interface PlaylistGroup {
  id: string
  name: string
  playlists: Array<{ id: string; name: string }>
  transition_after_songs?: number
  transition_after_minutes?: number
}

export interface McpServerConfig {
  name: string
  url: string
}

export type ToolEntry =
  | string
  | { name: string; [key: string]: unknown }
  | { path: string; [key: string]: unknown }
  | { mcp: string; tool: string; arguments?: Record<string, unknown> }

export interface SegmentConfig {
  id: string
  trigger: SegmentTrigger
  prompt: string
  interval?: number
  interval_minutes?: number
  tools?: ToolEntry[]
  voice_id?: string
  host?: string
}

export interface ShowConfig {
  show: {
    name: string
    host: string
    tone: string
    style: string
    language?: string
    location?: string
    news_feed?: string
    system_prompt?: string
    connect_device_name?: string
    segment_audio?: 'duck' | 'pause'
    duck_volume?: number
    ignore_external_pause?: boolean
  }
  ai: {
    provider: string
    model: string
  }
  elevenlabs: {
    voice_id: string
    model_id: string
  }
  spotify: {
    playlists?: Array<{ id: string; name: string }>
    groups?: PlaylistGroup[]
    // The mode not in use, kept by the settings panel so switching back restores it
    saved_playlists?: Array<{ id: string; name: string }>
    saved_groups?: PlaylistGroup[]
    device?: string
    transition_after_minutes?: number
    transition_after_songs?: number
  }
  mcp?: {
    servers: McpServerConfig[]
  }
  segments: SegmentConfig[]
}

export interface Track {
  id: string
  uri: string
  name: string
  artist: string
  artists: string[]
  album: string
  duration_ms: number
  image?: string
}

export interface SegmentContext {
  show: {
    name: string
    host: string
    tone: string
    style: string
  }
  currentTrack: Track | null
  nextTrack: Track | null
  /** True for before_song: currentTrack has not started playing yet */
  trackIsUpcoming?: boolean
  timeOfDay: string
  recentSegments: Array<{ id: string; text: string }>
  currentGroup?: { id: string; name: string }
  nextGroup?: { id: string; name: string }
}

const VALID_TRIGGERS: SegmentTrigger[] = [
  'show_start',
  'show_end',
  'before_song',
  'after_song',
  'interval_minutes',
  'group_transition',
]

export function loadConfig(configPath: string): ShowConfig {
  let raw: string
  try {
    raw = readFileSync(configPath, 'utf-8')
  } catch {
    throw new Error(`Cannot read config file: ${configPath}`)
  }

  let parsed: unknown
  try {
    parsed = parse(raw)
  } catch (err) {
    throw new Error(`Failed to parse YAML config: ${(err as Error).message}`)
  }

  const cfg = parsed as Record<string, unknown>

  assertField(cfg, 'show', 'object')
  const show = cfg.show as Record<string, unknown>
  assertField(show, 'name', 'string', 'show.name')
  assertField(show, 'host', 'string', 'show.host')
  assertField(show, 'tone', 'string', 'show.tone')
  assertField(show, 'style', 'string', 'show.style')

  assertField(cfg, 'ai', 'object')
  const ai = cfg.ai as Record<string, unknown>
  assertField(ai, 'provider', 'string', 'ai.provider')
  assertField(ai, 'model', 'string', 'ai.model')

  assertField(cfg, 'elevenlabs', 'object')
  const elevenlabs = cfg.elevenlabs as Record<string, unknown>
  assertField(elevenlabs, 'voice_id', 'string', 'elevenlabs.voice_id')
  assertField(elevenlabs, 'model_id', 'string', 'elevenlabs.model_id')

  assertField(cfg, 'spotify', 'object')
  const spotify = cfg.spotify as Record<string, unknown>
  const hasGroups = Array.isArray(spotify.groups) && (spotify.groups as unknown[]).length > 0
  const hasPlaylists = Array.isArray(spotify.playlists) && (spotify.playlists as unknown[]).length > 0
  if (!hasGroups && !hasPlaylists) {
    throw new Error('Config error: spotify must have either playlists or groups configured')
  }
  if (hasPlaylists) {
    for (const pl of spotify.playlists as Array<Record<string, unknown>>) {
      if (!pl.id || typeof pl.id !== 'string') {
        throw new Error('Config error: each spotify playlist must have an id string')
      }
    }
  }
  if (hasGroups) {
    for (const group of spotify.groups as Array<Record<string, unknown>>) {
      if (!group.id || typeof group.id !== 'string') throw new Error('Config error: each spotify group must have an id string')
      if (!group.name || typeof group.name !== 'string') throw new Error('Config error: each spotify group must have a name string')
      if (!Array.isArray(group.playlists) || (group.playlists as unknown[]).length === 0) {
        throw new Error(`Config error: group "${group.id}" must have a non-empty playlists array`)
      }
      for (const pl of group.playlists as Array<Record<string, unknown>>) {
        if (!pl.id || typeof pl.id !== 'string') {
          throw new Error(`Config error: each playlist in group "${group.id}" must have an id string`)
        }
      }
    }
  }

  const segments: SegmentConfig[] = []
  if (Array.isArray(cfg.segments)) {
    for (const seg of cfg.segments) {
      const s = seg as Record<string, unknown>
      if (!s.id || typeof s.id !== 'string') throw new Error('Config error: each segment must have an id')
      if (!s.trigger || !VALID_TRIGGERS.includes(s.trigger as SegmentTrigger)) {
        throw new Error(`Config error: segment "${s.id}" has invalid trigger "${s.trigger}". Valid: ${VALID_TRIGGERS.join(', ')}`)
      }
      if (!s.prompt || typeof s.prompt !== 'string') {
        throw new Error(`Config error: segment "${s.id}" must have a prompt string`)
      }
      if (s.trigger === 'interval_minutes' && (!s.interval_minutes || typeof s.interval_minutes !== 'number')) {
        throw new Error(`Config error: segment "${s.id}" with trigger "interval_minutes" must have interval_minutes number`)
      }
      segments.push(s as unknown as SegmentConfig)
    }
  }

  let mcp: ShowConfig['mcp'] | undefined
  if ('mcp' in cfg && cfg.mcp != null) {
    const mcpRaw = cfg.mcp as Record<string, unknown>
    if (!Array.isArray(mcpRaw.servers)) {
      throw new Error('Config error: mcp.servers must be an array')
    }
    const servers: McpServerConfig[] = []
    for (const s of mcpRaw.servers) {
      const srv = s as Record<string, unknown>
      if (!srv.name || typeof srv.name !== 'string') throw new Error('Config error: each mcp server must have a name string')
      if (!srv.url || typeof srv.url !== 'string') throw new Error('Config error: each mcp server must have a url string')
      let parsedUrl: URL
      try {
        parsedUrl = new URL(srv.url)
      } catch {
        throw new Error(`Config error: mcp server "${srv.name}" has an invalid url "${srv.url}"`)
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new Error(`Config error: mcp server "${srv.name}" url must use http or https, got "${parsedUrl.protocol.slice(0, -1)}" instead`)
      }
      servers.push({ name: srv.name, url: srv.url })
    }
    mcp = { servers }
  }

  return {
    show: show as ShowConfig['show'],
    ai: ai as ShowConfig['ai'],
    elevenlabs: elevenlabs as ShowConfig['elevenlabs'],
    spotify: spotify as ShowConfig['spotify'],
    mcp,
    segments,
  }
}

function assertField(obj: Record<string, unknown>, key: string, type: string, path?: string): void {
  const label = path ?? key
  if (!(key in obj)) throw new Error(`Config error: missing required field "${label}"`)
  if (type === 'object') {
    if (typeof obj[key] !== 'object' || obj[key] === null) {
      throw new Error(`Config error: "${label}" must be an object`)
    }
  } else if (typeof obj[key] !== type) {
    throw new Error(`Config error: "${label}" must be a ${type}`)
  }
}

const VARIABLE_REGEX = /\{\{([^}]+)\}\}/g

const ALIASES: Record<string, string> = {
  host: 'show.host',
}

export function renderTemplate(template: string, context: SegmentContext, extras?: Record<string, string | number>): string {
  const flat: Record<string, string> = {
    'show.name': context.show.name,
    'show.host': context.show.host,
    'show.tone': context.show.tone,
    'show.style': context.show.style,
    host: context.show.host,
    'track.name': context.currentTrack?.name ?? 'the current track',
    'track.artist': context.currentTrack?.artist ?? 'the artist',
    'track.album': context.currentTrack?.album ?? '',
    'next.name': context.nextTrack?.name ?? 'an upcoming track',
    'next.artist': context.nextTrack?.artist ?? '',
    time: context.timeOfDay,
    'group.name': context.currentGroup?.name ?? '',
    'group.id': context.currentGroup?.id ?? '',
    'group.next_name': context.nextGroup?.name ?? '',
    'group.next_id': context.nextGroup?.id ?? '',
    ...(extras ? Object.fromEntries(Object.entries(extras).map(([k, v]) => [k, String(v)])) : {}),
  }

  return template.replace(VARIABLE_REGEX, (_, key: string) => {
    const k = key.trim()
    return flat[ALIASES[k] ?? k] ?? `{{${k}}}`
  })
}

export function getTimeOfDay(): string {
  return new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: 'numeric' })
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian',
  pt: 'Portuguese', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', da: 'Danish',
  no: 'Norwegian', fi: 'Finnish', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
  ru: 'Russian', ar: 'Arabic', tr: 'Turkish', hi: 'Hindi',
}

export function getLanguageName(code: string): string {
  return LANGUAGE_NAMES[code.toLowerCase().split('-')[0]] ?? code
}

export function buildDefaultSystemPrompt(config: ShowConfig): string {
  const lang = config.show.language
  const langInstruction = lang && lang !== 'en'
    ? ` Always speak and respond exclusively in ${getLanguageName(lang)}.`
    : ''
  return `You are ${config.show.host}, the host of "${config.show.name}", a radio show with a ${config.show.tone} tone and ${config.show.style} style. Keep your responses concise and natural-sounding, as they will be read aloud. Speak directly to the listener, be engaging, and stay in character. Do not use markdown, emojis, or formatting—just plain spoken words. Keep responses under 100 words unless the prompt requires more.${langInstruction}`
}