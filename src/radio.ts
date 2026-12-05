import { EventEmitter } from 'node:events'
import type { ShowConfig, SegmentConfig, SegmentContext, SegmentTrigger, Track, PlaylistGroup } from './config.js'
import { renderTemplate, getTimeOfDay } from './config.js'
import { SpotifyClient } from './clients/spotify.js'
import { ElevenLabsClient } from './clients/elevenlabs.js'
import { AIClient } from './clients/ai.js'
import { LibrespotDevice } from './connect/librespot.js'
import { playAudio } from './audio.js'
import { runTools } from './tools/index.js'
import { MCPClientManager } from './clients/mcp.js'

const FADE_DURATION_MS = 1500
const DUCK_VOLUME_DEFAULT = 15
const PREGEN_LEAD_MS = 20_000  // start pre-generating this many ms before track ends
const POLL_INTERVAL_MS = 3_000 // how often to check Spotify state

export type LogLevel = 'dim' | 'info' | 'success' | 'warn' | 'error' | 'segment'

export interface RadioEventMap {
  log: [{ level: LogLevel; text: string }]
  track: [{ track: Track; next: Track | null }]
  pause: []
  resume: []
  progress: [{ positionMs: number; durationMs: number }]
  'segment:start': [{ id: string }]
  'segment:done': [{ id: string; text: string; preGenerated: boolean }]
  'segment:end': [{ id: string }]
  group: [{ id: string; name: string }]
  queue: [{ next: Track | null }]
  ready: []
}

interface PreGenEntry {
  text: string
  audioPath: string
  trackId: string | undefined // the track this audio was written about
}

export class RadioStation extends EventEmitter {
  // Typed emit/on overloads
  emit<K extends keyof RadioEventMap>(event: K, ...args: RadioEventMap[K]): boolean {
    return super.emit(event, ...args)
  }
  on<K extends keyof RadioEventMap>(event: K, listener: (...args: RadioEventMap[K]) => void): this {
    return super.on(event, listener as (...args: unknown[]) => void)
  }
  off<K extends keyof RadioEventMap>(event: K, listener: (...args: RadioEventMap[K]) => void): this {
    return super.off(event, listener as (...args: unknown[]) => void)
  }

  private log(level: LogLevel, text: string): void {
    this.emit('log', { level, text })
  }
  private config: ShowConfig
  private spotify: SpotifyClient
  private elevenlabs: ElevenLabsClient
  private ai: AIClient
  private librespot: LibrespotDevice | null = null
  private mcpManager: MCPClientManager

  private isRunning = false
  private _isPlayingSegment = false  // locked during transitions / segment playback
  private isUserPaused = false      // user deliberately paused (CLI or Spotify app)
  private lastKnownIsPlaying = false

  private get isPlayingSegment(): boolean { return this._isPlayingSegment }
  private set isPlayingSegment(v: boolean) { this._isPlayingSegment = v }

  private trackQueue: Track[] = []
  private currentTrack: Track | null = null
  private nextTrack: Track | null = null
  private songCount = 0
  private currentVolume = 80

  // Group mode state
  private groupOrder: number[] = []
  private groupOrderCursor = 0
  private activeGroupIndex = 0
  private groupSongCount = 0
  private groupStartTime = 0
  private pendingGroupTransition = false
  private groupTransitionTimer: ReturnType<typeof setTimeout> | null = null
  // Overrides used only during group_transition narration so {{group.name}} / {{group.next_name}}
  // resolve to the correct outgoing / incoming group names.
  private groupTransitionFrom?: { id: string; name: string }
  private groupTransitionTo?: { id: string; name: string }

  private segmentHistory: Array<{ id: string; text: string }> = []
  private preGeneratedSegments = new Map<string, PreGenEntry>()
  private justDidGroupTransition = false
  private pendingIntervalSegments: SegmentConfig[] = [] // timed segments waiting for a free moment
  private isPauseToggling = false

  private trackEndTimer: ReturnType<typeof setTimeout> | null = null
  private preGenTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimers = new Map<string, { minutes: number; timer: ReturnType<typeof setInterval> }>()
  private configVersion = 0
  private updating: Promise<void> = Promise.resolve()
  private pollTimer: ReturnType<typeof setInterval> | null = null

  private targetDeviceId?: string

  private timerSetAt = 0
  private timerDuration = 0

  constructor(
    config: ShowConfig,
    spotifyClientId: string,
    elevenLabsApiKey: string,
    deviceId?: string
  ) {
    super()
    this.config = config
    this.spotify = new SpotifyClient(spotifyClientId)
    this.elevenlabs = new ElevenLabsClient(elevenLabsApiKey)
    this.ai = new AIClient(config.ai.provider, config.ai.model)
    this.mcpManager = new MCPClientManager(config.mcp?.servers ?? [])

    const connectName = config.show.connect_device_name
    if (connectName) {
      this.librespot = new LibrespotDevice(connectName, spotifyClientId)
    }

    this.targetDeviceId = deviceId
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  isInGroupMode(): boolean { return this.isGroupMode() }
  getGroups(): PlaylistGroup[] { return this.config.spotify.groups ?? [] }
  getPlaylists(): Array<{ id: string; name: string }> { return this.config.spotify.playlists ?? [] }
  getSegments(): SegmentConfig[] { return this.config.segments }
  getConfig(): ShowConfig['show'] { return this.config.show }
  getSettings(): ShowConfig { return this.config }

  /** Applies an edited config to the running show. Calls are handled one at a time. */
  updateConfig(next: ShowConfig): Promise<void> {
    const run = this.updating.then(() => this.applyConfig(next))
    this.updating = run.catch(() => {})
    return run
  }

  private async applyConfig(next: ShowConfig): Promise<void> {
    const previous = this.config
    const activeId = this.isGroupMode() ? this.getActiveGroup().id : undefined
    // What should be playing under a config: the current block's playlists, or the flat list
    const playlistsFor = (c: ShowConfig) => c.spotify.groups?.length
      ? (c.spotify.groups.find(g => g.id === activeId) ?? c.spotify.groups[0]).playlists
      : c.spotify.playlists ?? []
    const sources = (c: ShowConfig) => JSON.stringify([Boolean(c.spotify.groups?.length), playlistsFor(c).map(p => p.id)])

    // Load new music first, while the show carries on with the old settings
    let tracks: Track[] | null = null
    if (sources(previous) !== sources(next)) {
      const loaded: Track[] = []
      for (const playlist of playlistsFor(next)) {
        try {
          loaded.push(...await this.spotify.getPlaylistTracks(playlist.id))
        } catch (err) {
          this.log('warn', `Failed to load playlist ${playlist.id}: ${(err as Error).message}`)
        }
      }
      if (loaded.length > 0) tracks = shuffle(loaded)
      else this.log('warn', 'No tracks in the new playlists, so the current queue stays')
    }

    // Never swap settings halfway through a transition or a host break
    while (this.isRunning && this.isPlayingSegment) await new Promise(r => setTimeout(r, 250))
    if (!this.isRunning) return

    this.config = next
    this.configVersion++
    this.discardPreGenerated() // written with the old settings

    if (next.ai.provider !== previous.ai.provider || next.ai.model !== previous.ai.model) {
      this.ai = new AIClient(next.ai.provider, next.ai.model)
    }
    if (JSON.stringify(next.mcp) !== JSON.stringify(previous.mcp)) {
      void this.mcpManager.disconnect()
      this.mcpManager = new MCPClientManager(next.mcp?.servers ?? [])
    }

    this.applyGroupSettings(previous, activeId)

    if (tracks) {
      this.trackQueue = tracks
      this.nextTrack = tracks[0]
      this.emit('queue', { next: this.nextTrack })
    }

    this.pendingIntervalSegments = this.pendingIntervalSegments.flatMap(old =>
      next.segments.filter(s => s.id === old.id && s.trigger === 'interval_minutes'))
    this.scheduleIntervalSegments()

    if (this.trackEndTimer && !this.isUserPaused) {
      this.schedulePreGeneration(this.timerDuration - (Date.now() - this.timerSetAt) + 5000)
    }

    if (next.show.connect_device_name !== previous.show.connect_device_name) {
      this.log('warn', 'The device change takes effect the next time you start the show')
    }
    this.log('success', 'New settings applied')
  }

  async start(): Promise<void> {
    this.isRunning = true
    this.emitBanner()
    await this.initQueue()

    if (this.librespot) {
      this.log('dim', `Starting Spotify Connect device "${this.librespot.deviceName}"...`)
      await this.librespot.start()
      this.log('dim', 'Waiting for device to register...')
      this.targetDeviceId = await this.librespot.resolveDeviceId(this.spotify)
      this.log('success', 'Spotify Connect device ready')
    } else if (this.targetDeviceId) {
      this.log('dim', `Transferring playback to device ${this.targetDeviceId}...`)
      await this.spotify.transferPlayback(this.targetDeviceId)
    } else {
      this.log('dim', 'Resolving active Spotify device...')
      this.targetDeviceId = await this.spotify.ensureActiveDevice()
    }
    this.emit('ready')

    // Peek at the first track so show_start segments can reference {{track.name}} etc.
    this.currentTrack = this.trackQueue[0] ?? null
    this.nextTrack = this.trackQueue[1] ?? null

    await this.handleTrigger('show_start')
    await this.startNextSong()

    this.scheduleIntervalSegments()
    this.startPolling()
  }

  async stop(): Promise<void> {
    if (!this.isRunning) return
    this.isRunning = false

    this.clearTimers()
    this.pendingIntervalSegments = []
    this.discardPreGenerated()

    // Pause Spotify first so music stops immediately even if show_end is slow
    await this.spotify.pause(this.targetDeviceId).catch(() => {})

    if (!this.isPlayingSegment) {
      this.isPlayingSegment = true
      await this.handleTrigger('show_end').catch(() => {})
    }

    await this.librespot?.stop().catch(() => {})
    await this.mcpManager.disconnect().catch(() => {})
  }

  /** Skip the current track. Plays any already pre-generated before_song, skips after_song. */
  async skip(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment) return
    this.isPlayingSegment = true
    this.isUserPaused = false

    try {
      // Discard after_song pre-gen — not relevant for a skipped song
      this.discardPreGeneratedByTrigger('after_song')
      // Cancel the pre-gen timer (it was for the song we're skipping)
      if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
      if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }

      this.log('info', '⏭ Skipping...')
      if (this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, 0, 500, this.targetDeviceId)
      }
      await this.spotify.pause(this.targetDeviceId)

      await this.startNextSong({ skipBeforeSongIfNotReady: true })
    } catch (err) {
      this.log('error', `Skip failed: ${(err as Error).message}`)
    } finally {
      this.isPlayingSegment = false
    }
  }

  /** Restart the current track from the beginning (seek to 0). */
  async restartCurrentTrack(): Promise<void> {
    if (!this.isRunning || !this.currentTrack) return
    try {
      await this.spotify.seek(0, this.targetDeviceId)
      if (this.isUserPaused) {
        this.isUserPaused = false
        this.emit('resume')
        await this.spotify.resume(this.targetDeviceId)
      }
      // Re-sync end timer from the full duration
      this.setTrackEndTimer(this.currentTrack.duration_ms)
    } catch (err) {
      this.log('error', `Restart failed: ${(err as Error).message}`)
    }
  }

  /** Full DJ transition: fade out → after_song segment → before_song → next song. */
  async advance(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment) return
    this.isPlayingSegment = true
    this.isUserPaused = false

    try {
      if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
      if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }

      this.log('info', '⏭ DJ transition...')
      if (this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, 0, FADE_DURATION_MS, this.targetDeviceId)
      }
      await this.spotify.pause(this.targetDeviceId)
      this.lastKnownIsPlaying = false

      await this.handleTrigger('after_song')
      await this.startNextSong()
    } catch (err) {
      this.log('error', `Advance failed: ${(err as Error).message}`)
    } finally {
      this.isPlayingSegment = false
    }
  }

  /** Toggle pause/resume. Tracks user intent separately from segment transitions. */
  async togglePause(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment || this.isPauseToggling) return
    this.isPauseToggling = true
    try {
      if (this.isUserPaused) {
        this.isUserPaused = false
        this.lastKnownIsPlaying = true
        this.emit('resume')  // optimistic — update UI immediately
        await this.spotify.resume(this.targetDeviceId)

        // Re-sync the timer from actual Spotify state
        const state = await this.spotify.getPlaybackState()
        if (state?.progress_ms !== undefined && state.item) {
          const remaining = state.item.duration_ms - state.progress_ms
          this.setTrackEndTimer(remaining)
        }
      } else {
        this.isUserPaused = true
        this.lastKnownIsPlaying = false
        if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }
        if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
        this.emit('pause')  // optimistic — update UI immediately
        await this.spotify.pause(this.targetDeviceId)
      }
    } catch (err) {
      this.log('error', `Toggle pause failed: ${(err as Error).message}`)
    } finally {
      this.isPauseToggling = false
    }
  }

  /** Jump directly to a named group (group mode only). */
  async jumpToGroup(groupId: string): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment || !this.isGroupMode()) return
    const groups = this.config.spotify.groups!
    const targetIdx = groups.findIndex(g => g.id === groupId)
    if (targetIdx === -1 || targetIdx === this.activeGroupIndex) return

    this.isPlayingSegment = true
    this.isUserPaused = false
    try {
      if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
      if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }

      this.log('info', `⏭ Switching to group: ${groups[targetIdx].name}`)
      if (this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, 0, FADE_DURATION_MS, this.targetDeviceId)
      }
      await this.spotify.pause(this.targetDeviceId)
      this.lastKnownIsPlaying = false

      const outgoing = { id: this.getActiveGroup().id, name: this.getActiveGroup().name }
      if (this.groupTransitionTimer) { clearTimeout(this.groupTransitionTimer); this.groupTransitionTimer = null }
      this.discardPreGenerated()

      // Update group cursor to point at the target
      const cursorIdx = this.groupOrder.indexOf(targetIdx)
      if (cursorIdx !== -1) {
        this.groupOrderCursor = cursorIdx
      } else {
        // Splice target into current position so normal rotation continues from here
        this.groupOrder.splice(this.groupOrderCursor, 0, targetIdx)
      }
      this.activeGroupIndex = targetIdx
      this.groupSongCount = 0
      this.groupStartTime = Date.now()
      this.pendingGroupTransition = false

      const newGroup = this.getActiveGroup()
      this.emit('group', { id: newGroup.id, name: newGroup.name })
      const tracks = await this.fetchGroupTracks(newGroup)
      if (tracks.length > 0) this.trackQueue = tracks
      this.scheduleGroupTransitionTimer(newGroup)

      this.currentTrack = this.trackQueue[0] ?? null
      this.nextTrack = this.trackQueue[1] ?? null
      this.groupTransitionFrom = outgoing
      this.groupTransitionTo = { id: newGroup.id, name: newGroup.name }
      await this.handleTrigger('group_transition')
      this.groupTransitionFrom = undefined
      this.groupTransitionTo = undefined
      this.justDidGroupTransition = true

      await this.startNextSong()
    } catch (err) {
      this.log('error', `Group switch failed: ${(err as Error).message}`)
    } finally {
      this.isPlayingSegment = false
    }
  }

  /** Jump to a specific playlist (flat playlist mode only). */
  async jumpToPlaylist(playlistId: string): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment || this.isGroupMode()) return
    const playlist = (this.config.spotify.playlists ?? []).find(p => p.id === playlistId)
    if (!playlist) return

    this.isPlayingSegment = true
    this.isUserPaused = false
    try {
      if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
      if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }

      this.log('info', `⏭ Switching to playlist: ${playlist.name || playlist.id}`)
      if (this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, 0, FADE_DURATION_MS, this.targetDeviceId)
      }
      await this.spotify.pause(this.targetDeviceId)
      this.lastKnownIsPlaying = false
      this.discardPreGenerated()

      const tracks = await this.spotify.getPlaylistTracks(playlistId)
      if (tracks.length > 0) this.trackQueue = shuffle(tracks)

      await this.startNextSong()
    } catch (err) {
      this.log('error', `Playlist switch failed: ${(err as Error).message}`)
    } finally {
      this.isPlayingSegment = false
    }
  }

  /** Manually fire any segment by id, bypassing interval logic. */
  async runSegment(segmentId: string): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment) return
    const segment = this.config.segments.find(s => s.id === segmentId)
    if (!segment) return

    this.isPlayingSegment = true
    try {
      const mode = this.config.show.segment_audio ?? 'pause'
      const duckVolume = this.config.show.duck_volume ?? DUCK_VOLUME_DEFAULT
      if (mode === 'duck' && this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, duckVolume, FADE_DURATION_MS, this.targetDeviceId)
        await this.executeSegment(segment)
        await this.spotify.fadeVolume(duckVolume, this.currentVolume, FADE_DURATION_MS, this.targetDeviceId)
      } else {
        await this.spotify.pause(this.targetDeviceId)
        await this.executeSegment(segment)
        if (!this.isUserPaused) await this.spotify.resume(this.targetDeviceId)
      }
    } catch (err) {
      this.log('error', `Segment run failed: ${(err as Error).message}`)
    } finally {
      this.isPlayingSegment = false
    }
  }

  // ─── Initialisation ────────────────────────────────────────────────────────

  private async initQueue(): Promise<void> {
    if (this.isGroupMode()) {
      const groups = this.config.spotify.groups!
      this.groupOrder = shuffle(Array.from({ length: groups.length }, (_, i) => i))
      this.groupOrderCursor = 0
      this.activeGroupIndex = this.groupOrder[0]
      this.groupSongCount = 0
      this.groupStartTime = Date.now()
      const group = this.getActiveGroup()
      const tracks = await this.fetchGroupTracks(group)
      if (tracks.length === 0) {
        throw new Error(`No tracks loaded from group "${group.name}". Check your playlist IDs.`)
      }
      this.trackQueue = tracks
      this.log('success', `Loaded ${tracks.length} tracks · Group "${group.name}" (${groups.length} group(s) configured)`)
      this.scheduleGroupTransitionTimer(group)
      return
    }
    const allTracks: Track[] = []
    for (const playlist of this.config.spotify.playlists ?? []) {
      this.log('dim', `Loading playlist: ${playlist.name || playlist.id}...`)
      try {
        const tracks = await this.spotify.getPlaylistTracks(playlist.id)
        allTracks.push(...tracks)
      } catch (err) {
        this.log('warn', `Failed to load playlist ${playlist.id}: ${(err as Error).message}`)
      }
    }
    if (allTracks.length === 0) {
      throw new Error('No tracks loaded from any playlist. Check your Spotify playlist IDs.')
    }
    this.trackQueue = shuffle(allTracks)
    this.log('success', `Loaded ${this.trackQueue.length} tracks from ${(this.config.spotify.playlists ?? []).length} playlist(s)`)
  }

  // ─── Song transitions ──────────────────────────────────────────────────────

  private async startNextSong(opts: { skipBeforeSongIfNotReady?: boolean } = {}): Promise<void> {
    if (!this.isRunning) return

    // Group transition: load the new group's queue first so {{track.name}} / {{track.artist}}
    // in the narration refer to the first upcoming track of the incoming group.
    if (this.isGroupMode() && this.pendingGroupTransition) {
      const outgoing = { id: this.getActiveGroup().id, name: this.getActiveGroup().name }
      await this.switchToNextGroup()
      this.pendingGroupTransition = false
      // Peek at the new group's first two tracks so context is correct during narration
      this.currentTrack = this.trackQueue[0] ?? null
      this.nextTrack = this.trackQueue[1] ?? null
      // Set context overrides so {{group.name}} = outgoing, {{group.next_name}} = incoming
      this.groupTransitionFrom = outgoing
      this.groupTransitionTo = { id: this.getActiveGroup().id, name: this.getActiveGroup().name }
      await this.handleTrigger('group_transition')
      this.groupTransitionFrom = undefined
      this.groupTransitionTo = undefined
      this.justDidGroupTransition = true
    }

    if (this.trackQueue.length < 2) {
      this.trackQueue.push(...await this.refillQueue())
    }

    this.currentTrack = this.trackQueue.shift() ?? null
    this.nextTrack = this.trackQueue[0] ?? null

    if (!this.currentTrack) return

    if (opts.skipBeforeSongIfNotReady) {
      // Only play before_song if it was already pre-generated (instant, no delay)
      await this.handleTriggerPreGenOnly('before_song')
    } else if (this.justDidGroupTransition) {
      // group_transition segment already introduced the first song of the new group — skip before_song
      this.justDidGroupTransition = false
    } else {
      await this.handleTrigger('before_song')
    }

    if (!this.isRunning) return

    this.emit('track', { track: this.currentTrack, next: this.nextTrack })

    try {
      await this.spotify.play(this.currentTrack.uri, this.targetDeviceId)
      if (this.nextTrack) {
        await this.spotify.addToQueue(this.nextTrack.uri, this.targetDeviceId)
      }
      await this.restoreVolume()
    } catch (err) {
      this.log('error', `Failed to start Spotify playback: ${(err as Error).message}`)
      return
    }

    this.songCount++

    // Group song count tracking and song-count-based transition threshold
    if (this.isGroupMode()) {
      this.groupSongCount++
      const group = this.getActiveGroup()
      const songThreshold = group.transition_after_songs ?? this.config.spotify.transition_after_songs
      if (!this.pendingGroupTransition && songThreshold != null && this.groupSongCount >= songThreshold) {
        this.pendingGroupTransition = true
      }
    }

    // Wait for Spotify to confirm playback started (up to ~5 s in 1.25 s steps).
    // This keeps isPlayingSegment = true until we're sure, preventing the poll from
    // falsely detecting a pause and setting isUserPaused = true.
    let state = await this.spotify.getPlaybackState()
    for (let attempt = 0; attempt < 4 && !state?.is_playing; attempt++) {
      await new Promise(r => setTimeout(r, 1250))
      state = await this.spotify.getPlaybackState()
    }

    // Only mark as playing once Spotify confirms it; if it never confirms the poll
    // will pick up real playback state on its own without falsely pausing.
    this.lastKnownIsPlaying = state?.is_playing ?? false

    const progress = state?.progress_ms ?? 0
    const duration = state?.item?.duration_ms ?? this.currentTrack.duration_ms
    const remaining = Math.max(duration - progress, 0)

    // Sync volume so we know what to restore to after future fades
    const deviceVolume = (state?.device as { volume_percent?: number } | null)?.volume_percent
    if (deviceVolume !== undefined && deviceVolume > 0) {
      this.currentVolume = deviceVolume
    }

    this.setTrackEndTimer(remaining)
  }

  private setTrackEndTimer(remainingMs: number): void {
    if (this.trackEndTimer) clearTimeout(this.trackEndTimer)

    const delay = Math.max(remainingMs - 5000, 1000)
    this.timerSetAt = Date.now()
    this.timerDuration = delay

    this.trackEndTimer = setTimeout(() => {
      this.onTrackNearlyDone().catch(err => {
        this.log('error', `Track transition error: ${(err as Error).message}`)
        this.isPlayingSegment = false
      })
    }, delay)

    this.schedulePreGeneration(remainingMs)
  }

  private async onTrackNearlyDone(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment) return
    this.isPlayingSegment = true

    try {
      if (this.librespot) {
        await this.spotify.fadeVolume(this.currentVolume, 0, FADE_DURATION_MS, this.targetDeviceId)
      }
      await this.spotify.pause(this.targetDeviceId)
      this.lastKnownIsPlaying = false

      await this.handleTrigger('after_song')
      await this.startNextSong()
    } finally {
      this.isPlayingSegment = false
    }
  }

  // ─── Pre-generation ────────────────────────────────────────────────────────

  private schedulePreGeneration(remainingMs: number): void {
    if (this.preGenTimer) clearTimeout(this.preGenTimer)
    const delay = remainingMs - PREGEN_LEAD_MS
    if (delay < 2000) return // not enough runway

    this.preGenTimer = setTimeout(() => {
      this.preGenerateNextTransition().catch(() => {})
    }, delay)
  }

  private async preGenerateNextTransition(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment) return

    // songCount does not change between now and the transition, so use the same
    // rule that decides what actually plays there.
    const version = this.configVersion
    const toPreGen = this.config.segments.filter(s =>
      (s.trigger === 'after_song' || s.trigger === 'before_song') &&
      this.shouldFireSegment(s) &&
      !this.hasFreshPreGen(s, this.preGenTargetId(s.trigger))
    )
    if (toPreGen.length === 0) return

    this.log('dim', `[Pre-gen] Preparing ${toPreGen.length} segment(s) in background...`)

    // Generate all in parallel
    await Promise.allSettled(toPreGen.map(async segment => {
      try {
        const context = this.buildPreGenContext(segment.trigger)
        const trackId = this.preGenTargetId(segment.trigger)
        const toolData = await runTools(segment.tools, this.config.show, this.mcpManager)
        const prompt = renderTemplate(segment.prompt, context, toolData)
        const text = await this.ai.generateSegmentText(prompt, this.config, context)
        if (!text) return

        const audioPath = await this.synthesize(text)
        if (!audioPath) return

        if (version !== this.configVersion) {
          await this.elevenlabs.cleanup(audioPath) // settings changed while this was being made
          return
        }
        this.preGeneratedSegments.set(segment.id, { text, audioPath, trackId })
      } catch {
        // Non-fatal — executeSegment will generate on-demand if missing
      }
    }))

    const ready = [...this.preGeneratedSegments.keys()]
    if (ready.length > 0) {
      this.log('dim', `[Pre-gen] Ready: ${ready.join(', ')}`)
    }
  }

  private preGenTargetId(trigger: SegmentTrigger): string | undefined {
    return trigger === 'before_song' ? this.nextTrack?.id : this.currentTrack?.id
  }

  private hasFreshPreGen(segment: SegmentConfig, trackId: string | undefined): boolean {
    const entry = this.preGeneratedSegments.get(segment.id)
    return !!entry && entry.trackId === trackId
  }

  // ─── Segment execution ─────────────────────────────────────────────────────

  private async handleTrigger(trigger: SegmentTrigger): Promise<void> {
    const segments = this.config.segments.filter(s => s.trigger === trigger)
    for (const segment of segments) {
      if (!this.shouldFireSegment(segment)) continue
      await this.executeSegment(segment)
    }
  }

  /** Only fires segments that already have pre-generated audio (zero wait time). */
  private async handleTriggerPreGenOnly(trigger: SegmentTrigger): Promise<void> {
    const segments = this.config.segments.filter(s => s.trigger === trigger)
    for (const segment of segments) {
      if (!this.shouldFireSegment(segment)) continue
      if (!this.hasFreshPreGen(segment, this.currentTrack?.id)) continue
      await this.executeSegment(segment)
    }
  }

  private shouldFireSegment(segment: SegmentConfig): boolean {
    if (segment.trigger === 'before_song') {
      if (this.songCount === 0) return false // intro already introduces the first song
      const interval = segment.interval ?? 1
      return this.songCount % interval === 0
    }
    if (segment.trigger === 'after_song') {
      const interval = segment.interval ?? 1
      return this.songCount % interval === 0
    }
    return true
  }

  private async executeSegment(segment: SegmentConfig): Promise<void> {
    let preGen = this.preGeneratedSegments.get(segment.id)
    this.preGeneratedSegments.delete(segment.id)

    // Never play audio that was written about a different track
    if (preGen && preGen.trackId !== this.currentTrack?.id) {
      await this.elevenlabs.cleanup(preGen.audioPath)
      preGen = undefined
    }

    let text: string
    let audioPath: string | null

    if (preGen) {
      text = preGen.text
      audioPath = preGen.audioPath
      this.emit('segment:done', { id: segment.id, text, preGenerated: true })
    } else {
      this.emit('segment:start', { id: segment.id })
      const context = this.buildContext()
      context.trackIsUpcoming = segment.trigger === 'before_song'
      // Apply per-segment host override to context so {{host}} resolves correctly
      if (segment.host) {
        context.show = { ...context.show, host: segment.host }
      }
      const toolData = await runTools(segment.tools, this.config.show, this.mcpManager)
      const prompt = renderTemplate(segment.prompt, context, toolData)

      // Build a merged config for AI if this segment overrides the host/narrator
      const segmentConfig = segment.host
        ? { ...this.config, show: { ...this.config.show, host: segment.host } }
        : this.config

      const generated = await this.ai.generateSegmentText(prompt, segmentConfig, context)
      if (!generated) return
      text = generated

      this.emit('segment:done', { id: segment.id, text, preGenerated: false })
      audioPath = await this.synthesize(text, segment.voice_id)
      if (!audioPath) return
    }

    this.segmentHistory.push({ id: segment.id, text })
    if (this.segmentHistory.length > 10) this.segmentHistory.shift()

    try {
      await playAudio(audioPath)
    } catch (err) {
      this.log('warn', `Audio playback failed: ${(err as Error).message}`)
    } finally {
      await this.elevenlabs.cleanup(audioPath)
      this.emit('segment:end', { id: segment.id })
    }
  }

  private async synthesize(text: string, voiceId?: string): Promise<string | null> {
    return this.elevenlabs.synthesize(
      text,
      voiceId ?? this.config.elevenlabs.voice_id,
      this.config.elevenlabs.model_id,
      this.config.show.language
    )
  }

  // ─── Interval segments ─────────────────────────────────────────────────────

  /** Starts, restarts or stops timers to match the config. Unchanged ones keep their countdown. */
  private scheduleIntervalSegments(): void {
    const wanted = new Map(this.config.segments
      .filter(s => s.trigger === 'interval_minutes')
      .map(s => [s.id, s.interval_minutes ?? 20]))

    for (const [id, { minutes, timer }] of this.intervalTimers) {
      if (wanted.get(id) === minutes) continue
      clearInterval(timer)
      this.intervalTimers.delete(id)
    }

    for (const [id, minutes] of wanted) {
      if (this.intervalTimers.has(id)) continue
      const timer = setInterval(() => {
        const segment = this.config.segments.find(s => s.id === id)
        if (!segment) return
        // Queue first, so a busy or paused station delays the segment instead of losing it
        if (!this.pendingIntervalSegments.some(s => s.id === id)) {
          this.pendingIntervalSegments.push(segment)
        }
        void this.runPendingIntervalSegments()
      }, minutes * 60 * 1000)
      this.intervalTimers.set(id, { minutes, timer })
    }
  }

  /** Plays every waiting timed segment back to back in a single break. */
  private async runPendingIntervalSegments(): Promise<void> {
    if (!this.isRunning || this.isPlayingSegment || this.isUserPaused) return
    if (this.pendingIntervalSegments.length === 0) return
    this.isPlayingSegment = true

    // The end-of-track timer must not fire mid-break (it would be ignored and lost)
    if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }
    if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }

    const duck = this.config.show.segment_audio === 'duck' && this.librespot !== null
    const duckVolume = this.config.show.duck_volume ?? DUCK_VOLUME_DEFAULT

    try {
      if (duck) {
        await this.spotify.fadeVolume(this.currentVolume, duckVolume, FADE_DURATION_MS, this.targetDeviceId)
      } else {
        await this.spotify.pause(this.targetDeviceId)
      }

      let segment: SegmentConfig | undefined
      while (this.isRunning && (segment = this.pendingIntervalSegments.shift())) {
        try {
          await this.executeSegment(segment)
        } catch (err) {
          this.log('warn', `Interval segment error: ${(err as Error).message}`)
        }
      }

      if (!this.isRunning) return
      if (duck) {
        await this.spotify.fadeVolume(duckVolume, this.currentVolume, FADE_DURATION_MS, this.targetDeviceId)
      } else {
        await this.spotify.resume(this.targetDeviceId)
      }
    } catch (err) {
      this.log('warn', `Interval segment error: ${(err as Error).message}`)
    } finally {
      // Re-arm the end-of-track timer from where the song actually is
      const state = this.isRunning ? await this.spotify.getPlaybackState() : null
      if (this.isRunning && this.currentTrack) {
        const duration = state?.item?.duration_ms ?? this.currentTrack.duration_ms
        this.setTrackEndTimer(duration - (state?.progress_ms ?? 0))
      }
      this.isPlayingSegment = false
    }
  }

  // ─── Polling ───────────────────────────────────────────────────────────────

  private startPolling(): void {
    this.pollTimer = setInterval(async () => {
      if (!this.isRunning || this.isPlayingSegment) return

      // Catch up on timed segments that came due while the station was busy or paused
      if (this.pendingIntervalSegments.length > 0 && !this.isUserPaused) {
        await this.runPendingIntervalSegments()
        return
      }

      try {
        const state = await this.spotify.getPlaybackState()

        if (state === null) return // API error — can't determine state, skip cycle

        if (state.item) {
          this.emit('progress', { positionMs: state.progress_ms ?? 0, durationMs: state.item.duration_ms })
        }

        if (!state.is_playing) {
          if (this.isUserPaused) return // expected — user paused

          if (this.lastKnownIsPlaying) {
            // Was playing → now stopped externally (Spotify app pause / track end race)
            if (this.config.show.ignore_external_pause) {
              this.log('dim', '[Poll] Paused from Spotify app — auto-resuming')
              this.isPlayingSegment = true
              try {
                await this.spotify.resume(this.targetDeviceId)
                await new Promise(r => setTimeout(r, 1000))
                const resumed = await this.spotify.getPlaybackState()
                if (resumed?.is_playing) {
                  this.lastKnownIsPlaying = true
                  const remaining = (resumed.item as { duration_ms: number } | null)?.duration_ms
                    ? (resumed.item as { duration_ms: number }).duration_ms - (resumed.progress_ms ?? 0)
                    : this.currentTrack?.duration_ms ?? 0
                  this.setTrackEndTimer(remaining)
                } else if (this.currentTrack) {
                  // Resume didn't work — restart the track from the beginning
                  await this.spotify.play(this.currentTrack.uri, this.targetDeviceId)
                  this.lastKnownIsPlaying = true
                  this.setTrackEndTimer(this.currentTrack.duration_ms)
                }
              } catch {
                // Non-fatal — next poll cycle will retry
              } finally {
                this.isPlayingSegment = false
              }
            } else {
              this.log('dim', '[Poll] Paused from Spotify app')
              this.isUserPaused = true
              this.lastKnownIsPlaying = false
              if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }
              if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
              this.emit('pause')
            }
          }
          return
        }

        // Playback is active ─────────────────────────────────────────────────

        if (this.isUserPaused) {
          // User resumed from Spotify app
          this.log('dim', '[Poll] Resumed from Spotify app')
          this.isUserPaused = false
          this.emit('resume')
        }

        this.lastKnownIsPlaying = true

        // Sync volume from device so we restore to the user's current setting
        const deviceVolume = (state.device as { volume_percent?: number } | null)?.volume_percent
        if (deviceVolume !== undefined && deviceVolume > 0) {
          this.currentVolume = deviceVolume
        }

        const stateTrackId = (state.item as { id?: string } | null)?.id

        if (stateTrackId && stateTrackId !== this.currentTrack?.id) {
          // Track changed externally (skipped in Spotify app)
          const item = state.item as SpotifyItem | null
          if (item) {
            this.log('dim', `[Poll] Track changed externally → ${item.name}`)
            this.currentTrack = mapStateItem(item)
            this.nextTrack = this.trackQueue[0] ?? null
            this.emit('track', { track: this.currentTrack, next: this.nextTrack })
            // Discard stale pre-gen — it was for the old next track
            this.discardPreGenerated()
            const remaining = item.duration_ms - (state.progress_ms ?? 0)
            this.setTrackEndTimer(remaining)
          }
          return
        }

        // Same track: re-sync timer if it's drifted
        if (state.progress_ms !== undefined && state.item) {
          const item = state.item as { duration_ms: number }
          const actualRemaining = item.duration_ms - state.progress_ms
          const timerElapsed = Date.now() - this.timerSetAt
          const expectedRemaining = this.timerDuration - timerElapsed + 5000

          if (Math.abs(actualRemaining - expectedRemaining) > 10_000) {
            this.setTrackEndTimer(actualRemaining)
          }
        }
      } catch (err) {
        this.log('dim', `[Poll] Error: ${(err as Error).message}`)
      }
    }, POLL_INTERVAL_MS)
  }

  // ─── Context builders ──────────────────────────────────────────────────────

  private buildContext(): SegmentContext {
    return {
      show: {
        name: this.config.show.name,
        host: this.config.show.host,
        tone: this.config.show.tone,
        style: this.config.show.style,
      },
      currentTrack: this.currentTrack,
      nextTrack: this.nextTrack,
      timeOfDay: getTimeOfDay(),
      recentSegments: [...this.segmentHistory],
      currentGroup: this.isGroupMode() ? (this.groupTransitionFrom ?? { id: this.getActiveGroup().id, name: this.getActiveGroup().name }) : undefined,
      nextGroup: this.isGroupMode() ? (this.groupTransitionTo ?? this.peekNextGroup()) : undefined,
    }
  }

  private buildPreGenContext(trigger: SegmentTrigger): SegmentContext {
    const base = this.buildContext()
    if (trigger === 'before_song') {
      // When before_song fires, the old next track will be current
      return {
        ...base,
        currentTrack: this.nextTrack,
        nextTrack: this.trackQueue[1] ?? null,
        trackIsUpcoming: true,
      }
    }
    return base // after_song: current track is the one that will have just ended
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private async restoreVolume(): Promise<void> {
    await this.spotify.setVolume(this.currentVolume, this.targetDeviceId)
  }

  private discardPreGenerated(): void {
    for (const { audioPath } of this.preGeneratedSegments.values()) {
      this.elevenlabs.cleanup(audioPath).catch(() => {})
    }
    this.preGeneratedSegments.clear()
  }

  private discardPreGeneratedByTrigger(trigger: SegmentTrigger): void {
    for (const [id, entry] of this.preGeneratedSegments) {
      const seg = this.config.segments.find(s => s.id === id)
      if (seg?.trigger === trigger) {
        this.elevenlabs.cleanup(entry.audioPath).catch(() => {})
        this.preGeneratedSegments.delete(id)
      }
    }
  }

  private clearTimers(): void {
    if (this.trackEndTimer) { clearTimeout(this.trackEndTimer); this.trackEndTimer = null }
    if (this.preGenTimer) { clearTimeout(this.preGenTimer); this.preGenTimer = null }
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null }
    if (this.groupTransitionTimer) { clearTimeout(this.groupTransitionTimer); this.groupTransitionTimer = null }
    for (const { timer } of this.intervalTimers.values()) clearInterval(timer)
    this.intervalTimers.clear()
  }

  private async refillQueue(): Promise<Track[]> {
    if (this.isGroupMode()) {
      return this.fetchGroupTracks(this.getActiveGroup())
    }
    const allTracks: Track[] = []
    for (const playlist of this.config.spotify.playlists ?? []) {
      try {
        const tracks = await this.spotify.getPlaylistTracks(playlist.id)
        allTracks.push(...tracks)
      } catch (err) {
        this.log('warn', `Failed to refill from playlist: ${(err as Error).message}`)
      }
    }
    return shuffle(allTracks)
  }

  // ─── Group mode helpers ────────────────────────────────────────────────────

  private isGroupMode(): boolean {
    return !!(this.config.spotify.groups?.length)
  }

  private getActiveGroup(): PlaylistGroup {
    return this.config.spotify.groups![this.activeGroupIndex]
  }

  private peekNextGroup(): { id: string; name: string } | undefined {
    const groups = this.config.spotify.groups
    if (!groups?.length) return undefined
    const nextCursor = (this.groupOrderCursor + 1) % groups.length
    const g = groups[this.groupOrder[nextCursor]]
    return { id: g.id, name: g.name }
  }

  private async fetchGroupTracks(group: PlaylistGroup): Promise<Track[]> {
    const allTracks: Track[] = []
    for (const playlist of group.playlists) {
      this.log('dim', `Loading playlist: ${playlist.name || playlist.id} (${group.name})...`)
      try {
        const tracks = await this.spotify.getPlaylistTracks(playlist.id)
        allTracks.push(...tracks)
      } catch (err) {
        this.log('warn', `Failed to load playlist ${playlist.id}: ${(err as Error).message}`)
      }
    }
    return shuffle(allTracks)
  }

  private async switchToNextGroup(): Promise<void> {
    if (this.groupTransitionTimer) { clearTimeout(this.groupTransitionTimer); this.groupTransitionTimer = null }
    // Discard pre-generated segments — they were for the old group's tracks
    this.discardPreGenerated()
    this.groupOrderCursor++
    if (this.groupOrderCursor >= this.groupOrder.length) {
      // All groups played — re-shuffle and loop from the beginning
      this.groupOrder = shuffle(Array.from({ length: this.groupOrder.length }, (_, i) => i))
      this.groupOrderCursor = 0
    }
    this.activeGroupIndex = this.groupOrder[this.groupOrderCursor]
    this.groupSongCount = 0
    this.groupStartTime = Date.now()
    const group = this.getActiveGroup()
    this.log('info', `Switching to group: ${group.name}`)
    this.emit('group', { id: group.id, name: group.name })
    const tracks = await this.fetchGroupTracks(group)
    if (tracks.length > 0) this.trackQueue = tracks
    this.scheduleGroupTransitionTimer(group)
  }

  /** Brings genre block state in line with new settings, including a change of mode. */
  private applyGroupSettings(previous: ShowConfig, activeId: string | undefined): void {
    const groups = this.config.spotify.groups
    if (!groups?.length) {
      if (this.groupTransitionTimer) { clearTimeout(this.groupTransitionTimer); this.groupTransitionTimer = null }
      this.pendingGroupTransition = false
      this.justDidGroupTransition = false
      return
    }
    if (JSON.stringify(previous.spotify) === JSON.stringify(this.config.spotify)) return

    const found = groups.findIndex(g => g.id === activeId)
    this.activeGroupIndex = Math.max(found, 0)
    this.groupOrder = [this.activeGroupIndex, ...shuffle(groups.map((_, i) => i).filter(i => i !== this.activeGroupIndex))]
    this.groupOrderCursor = 0
    const group = this.getActiveGroup()

    const entered = found === -1 // came from flat playlists, or the playing block was removed
    if (entered) {
      this.groupSongCount = 0
      this.groupStartTime = Date.now()
      this.pendingGroupTransition = false
      this.emit('group', { id: group.id, name: group.name })
    }

    // An unchanged time limit keeps its countdown
    const before = previous.spotify.groups?.find(g => g.id === group.id)?.transition_after_minutes
      ?? previous.spotify.transition_after_minutes
    const after = group.transition_after_minutes ?? this.config.spotify.transition_after_minutes
    if (entered || before !== after) this.scheduleGroupTransitionTimer(group)

    const songs = group.transition_after_songs ?? this.config.spotify.transition_after_songs
    if (!entered && songs != null && this.groupSongCount >= songs) this.pendingGroupTransition = true
  }

  private scheduleGroupTransitionTimer(group: PlaylistGroup): void {
    if (this.groupTransitionTimer) { clearTimeout(this.groupTransitionTimer); this.groupTransitionTimer = null }
    const minutes = group.transition_after_minutes ?? this.config.spotify.transition_after_minutes
    if (minutes == null) return
    const ms = minutes * 60_000
    this.groupTransitionTimer = setTimeout(() => {
      this.pendingGroupTransition = true
    }, ms)
  }

  private emitBanner(): void {
    const { show, ai, spotify } = this.config
    const mode = show.segment_audio ?? 'pause'
    const deviceLabel = show.connect_device_name
      ? `librespot (${show.connect_device_name})`
      : 'Spotify Connect'
    const langLabel = show.language && show.language !== 'en'
      ? ` · ${show.language.toUpperCase()}`
      : ''
    this.log('info', `📻 ${show.name}${langLabel} — hosted by ${show.host}`)
    this.log('dim', `AI: ${ai.provider}/${ai.model} · Device: ${deviceLabel} · Segments: ${mode}`)
    if (spotify.groups?.length) {
      this.log('dim', `Groups: ${spotify.groups.map(g => g.name).join(', ')}`)
    } else {
      this.log('dim', `Playlists: ${(spotify.playlists ?? []).map(p => p.name || p.id).join(', ')}`)
    }
  }
}

// ─── Utilities ────────────────────────────────────────────────────────────────

interface SpotifyItem {
  id: string
  uri: string
  name: string
  artists: Array<{ name: string }>
  album: { name: string; images?: Array<{ url: string }> }
  duration_ms: number
}

function mapStateItem(item: SpotifyItem): Track {
  return {
    id: item.id,
    uri: item.uri,
    name: item.name,
    artist: item.artists[0]?.name ?? 'Unknown',
    artists: item.artists.map(a => a.name),
    album: item.album.name,
    duration_ms: item.duration_ms,
    image: item.album.images?.[0]?.url,
  }
}

function shuffle<T>(array: T[]): T[] {
  const arr = [...array]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}