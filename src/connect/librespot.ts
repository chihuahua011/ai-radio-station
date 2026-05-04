import { getValidToken } from '../auth/spotify.js'
import type { SpotifyClient } from '../clients/spotify.js'

export class LibrespotDevice {
  private process: ReturnType<typeof Bun.spawn> | null = null
  readonly deviceName: string
  private clientId: string

  constructor(deviceName: string, clientId: string) {
    this.deviceName = deviceName
    this.clientId = clientId
  }

  async start(): Promise<void> {
    const accessToken = await getValidToken(this.clientId)

    this.process = Bun.spawn(
      [
        'librespot',
        '--name', this.deviceName,
        '--bitrate', '320',
        '--access-token', accessToken,
        '--disable-audio-cache',
        '--initial-volume', '100',
      ],
      {
        stdout: 'ignore',
        stderr: 'ignore',
      }
    )

    this.process.exited.then(code => {
      // Only log if we didn't intentionally stop it
      if (this.process !== null && code !== 0) {
        console.error(`\nlibrespot exited unexpectedly (code ${code}). Audio playback may have stopped.`)
      }
      this.process = null
    }).catch(() => {})
  }

  async stop(): Promise<void> {
    if (this.process) {
      const p = this.process
      this.process = null // clear first so exit handler doesn't log
      p.kill()
      await p.exited.catch(() => {})
    }
  }

  /**
   * Polls Spotify's device list until the librespot device appears (up to timeoutMs).
   * librespot needs a second or two to register after starting.
   */
  async resolveDeviceId(spotify: SpotifyClient, timeoutMs = 20_000): Promise<string> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const devices = await spotify.getDevices()
        const match = devices.find(d => d.name === this.deviceName)
        if (match?.id) return match.id
      } catch {}
      await Bun.sleep(1500)
    }
    throw new Error(
      `Timed out waiting for librespot device "${this.deviceName}" to appear.\n` +
      `Make sure librespot is installed: brew install librespot`
    )
  }

  get isRunning(): boolean {
    return this.process !== null
  }

  static async isAvailable(): Promise<boolean> {
    try {
      const proc = Bun.spawn(['which', 'librespot'], { stdout: 'ignore', stderr: 'ignore' })
      return (await proc.exited) === 0
    } catch {
      return false
    }
  }
}
