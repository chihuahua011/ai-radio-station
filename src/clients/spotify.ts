import { SpotifyApi } from '@spotify/web-api-ts-sdk'
import type { Track as SpotifyTrack } from '@spotify/web-api-ts-sdk'
import { getValidToken } from '../auth/spotify.js'
import type { Track } from '../config.js'

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function withRetry<T>(fn: () => Promise<T>, retries = 3, baseDelay = 1000): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      const msg = String(err)
      if (msg.includes('401')) throw err // Don't retry auth failures
      if (attempt < retries - 1) {
        await sleep(baseDelay * Math.pow(2, attempt))
      }
    }
  }
  throw lastErr
}

function mapTrack(item: SpotifyTrack): Track {
  return {
    id: item.id,
    uri: item.uri,
    name: item.name,
    artist: item.artists[0]?.name ?? 'Unknown Artist',
    artists: item.artists.map(a => a.name),
    album: item.album.name,
    duration_ms: item.duration_ms,
    image: item.album.images[0]?.url,
  }
}

export class SpotifyClient {
  private clientId: string
  private cachedSdk: SpotifyApi | null = null
  private cachedToken: string | null = null

  constructor(clientId: string) {
    this.clientId = clientId
  }

  private async sdk(): Promise<SpotifyApi> {
    const token = await getValidToken(this.clientId)
    if (this.cachedSdk && this.cachedToken === token) {
      return this.cachedSdk
    }
    this.cachedSdk = SpotifyApi.withAccessToken(this.clientId, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: '',
    })
    this.cachedToken = token
    return this.cachedSdk
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    return withRetry(async () => {
      const token = await getValidToken(this.clientId)
      const tracks: Track[] = []
      let url: string | null = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=50`

      while (url) {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) {
          const body = await res.text()
          throw new Error(`Spotify API ${res.status}: ${body}`)
        }
        const page = (await res.json()) as {
          items: Array<{ item?: SpotifyTrack; track?: SpotifyTrack }>
          next: string | null
        }
        for (const entry of page.items) {
          const raw = entry.item ?? entry.track
          if (raw && raw.type === 'track') {
            tracks.push(mapTrack(raw))
          }
        }
        url = page.next
      }

      return tracks
    })
  }

  async getPlaybackState() {
    try {
      const api = await this.sdk()
      return await api.player.getPlaybackState()
    } catch {
      return null
    }
  }

  async getDevices() {
    const api = await this.sdk()
    const result = await api.player.getAvailableDevices()
    return result.devices
  }

  async transferPlayback(deviceId: string): Promise<void> {
    return withRetry(async () => {
      const api = await this.sdk()
      await api.player.transferPlayback([deviceId], true)
    })
  }

  /**
   * Ensures there is an active Spotify device to play on.
   * If a device is already active, returns its ID.
   * If no device is active, transfers playback to the first available device.
   * Throws if no devices are available at all.
   */
  async ensureActiveDevice(): Promise<string> {
    // Check if something is already playing
    const state = await this.getPlaybackState()
    if (state?.device?.id) {
      return state.device.id
    }

    // No active device — pick the first available one
    const devices = await this.getDevices()
    if (devices.length === 0) {
      throw new Error(
        'No Spotify devices found. Open Spotify on your computer, phone, or speaker first, then try again.'
      )
    }

    const device = devices[0]
    if (!device.id) throw new Error('Device has no ID')

    await this.transferPlayback(device.id)
    // Brief pause to let Spotify register the transfer
    await sleep(1500)

    return device.id
  }

  async play(trackUri: string, deviceId?: string): Promise<void> {
    return withRetry(async () => {
      const api = await this.sdk()
      await api.player.startResumePlayback(
        deviceId ?? '',
        undefined,
        [trackUri],
        undefined,
        0
      )
    })
  }

  async pause(deviceId?: string): Promise<void> {
    try {
      const api = await this.sdk()
      await api.player.pausePlayback(deviceId ?? '')
    } catch {
      // Ignore pause errors — player may already be paused
    }
  }

  async resume(deviceId?: string): Promise<void> {
    return withRetry(async () => {
      const api = await this.sdk()
      await api.player.startResumePlayback(deviceId ?? '')
    })
  }

  async addToQueue(trackUri: string, deviceId?: string): Promise<void> {
    try {
      const api = await this.sdk()
      await api.player.addItemToPlaybackQueue(trackUri, deviceId ?? '')
    } catch {
      // Queue errors are non-fatal
    }
  }

  async skipToNext(deviceId?: string): Promise<void> {
    try {
      const api = await this.sdk()
      await api.player.skipToNext(deviceId ?? '')
    } catch {}
  }

  async setVolume(percent: number, deviceId?: string): Promise<void> {
    try {
      const api = await this.sdk()
      const clamped = Math.round(Math.max(0, Math.min(100, percent)))
      await api.player.setPlaybackVolume(clamped, deviceId ?? '')
    } catch {
      // Volume errors are non-fatal
    }
  }

  async fadeVolume(
    from: number,
    to: number,
    durationMs: number,
    deviceId?: string
  ): Promise<void> {
    const STEPS = 12
    const stepDelay = durationMs / STEPS
    for (let i = 0; i <= STEPS; i++) {
      const vol = from + ((to - from) * i) / STEPS
      await this.setVolume(vol, deviceId)
      if (i < STEPS) await sleep(stepDelay)
    }
  }

  async seek(positionMs: number, deviceId?: string): Promise<void> {
    try {
      const api = await this.sdk()
      await api.player.seekToPosition(positionMs, deviceId ?? '')
    } catch {
      // Seek errors are non-fatal
    }
  }
}
