import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Subprocess, FileSink } from 'bun'
import type { Track } from './config.js'

const BINARY_PATH = join(import.meta.dir, '..', 'bin', 'NowPlayingHelper')

export type NowPlayingCommand =
  | { name: 'togglePlayPause' | 'nextTrack' | 'previousTrack' | 'advance' | 'quit' }
  | { name: 'jumpToGroup'; groupId: string }
  | { name: 'jumpToPlaylist'; playlistId: string }
  | { name: 'runSegment'; segmentId: string }

export interface MenuEntry {
  id: string
  name: string
}

export interface MenuData {
  nowPlayingLabel: string | null
  isPaused: boolean
  groups: MenuEntry[]
  playlists: MenuEntry[]
  segments: MenuEntry[]
}

interface NowPlayingEventMap {
  command: [NowPlayingCommand]
}

export class NowPlayingManager extends EventEmitter {
  emit<K extends keyof NowPlayingEventMap>(event: K, ...args: NowPlayingEventMap[K]): boolean {
    return super.emit(event, ...args)
  }
  on<K extends keyof NowPlayingEventMap>(event: K, listener: (...args: NowPlayingEventMap[K]) => void): this {
    return super.on(event, listener as (...args: unknown[]) => void)
  }
  off<K extends keyof NowPlayingEventMap>(event: K, listener: (...args: NowPlayingEventMap[K]) => void): this {
    return super.off(event, listener as (...args: unknown[]) => void)
  }

  private proc: Subprocess<'pipe', 'pipe', 'inherit'> | null = null
  private stdin: FileSink | null = null
  private encoder = new TextEncoder()

  /** Returns true if this platform and binary are available. */
  static isAvailable(): boolean {
    return process.platform === 'darwin' && existsSync(BINARY_PATH)
  }

  async start(): Promise<void> {
    if (!NowPlayingManager.isAvailable()) return

    this.proc = Bun.spawn([BINARY_PATH], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    })

    this.stdin = this.proc.stdin

    // Read commands from the helper's stdout asynchronously
    this.readStdout()
  }

  private async readStdout(): Promise<void> {
    if (!this.proc?.stdout) return
    const reader = this.proc.stdout.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          try {
            const msg = JSON.parse(trimmed) as Record<string, string>
            if (msg.type === 'command' && msg.name) {
              this.emit('command', msg as unknown as NowPlayingCommand)
            }
          } catch {
            // Ignore malformed output
          }
        }
      }
    } catch {
      // Process exited
    }
  }

  private send(payload: unknown): void {
    if (!this.stdin) return
    const line = JSON.stringify(payload) + '\n'
    this.stdin.write(this.encoder.encode(line))
  }

  updateTrack(track: Track): void {
    this.send({
      type: 'updateTrack',
      title: track.name,
      artist: track.artist,
      album: track.album,
      duration: track.duration_ms / 1000,
      artworkUrl: track.image ?? null,
    })
  }

  updatePlayback(state: 'playing' | 'paused'): void {
    this.send({ type: 'updatePlayback', state })
  }

  updateMenu(data: MenuData): void {
    this.send({ type: 'updateMenu', ...data })
  }

  async stop(): Promise<void> {
    if (!this.proc) return
    this.send({ type: 'exit' })
    // Give the helper a moment to clean up before force-killing
    await new Promise<void>(resolve => setTimeout(resolve, 200))
    try { this.proc.kill() } catch { /* already exited */ }
    this.proc = null
    this.stdin = null
  }
}
