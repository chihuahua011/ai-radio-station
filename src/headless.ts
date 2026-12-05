/**
 * Runs the station without the terminal UI, for the desktop app.
 * Events go out on stdout and commands come in on stdin, one JSON object per line.
 *
 *   headless.ts info|run|auth|get-config|save-config [show.yaml]
 */
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { format } from 'node:util'
import { loadConfig } from './config.js'
import type { ShowConfig } from './config.js'
import { runOAuthFlow, tokensExist, getValidToken } from './auth/spotify.js'
import { RadioStation } from './radio.js'
import { checkAudioPlayer } from './audio.js'
import { LibrespotDevice } from './connect/librespot.js'
import { readSettings, saveSettings } from './settings.js'

const send = (type: string, data: object = {}) => {
  process.stdout.write(JSON.stringify({ type, ...data }) + '\n')
}

// The engine and its clients print with console.*; turn that into log events
const forward = (level: string) => (...args: unknown[]) => {
  // eslint-disable-next-line no-control-regex
  send('log', { level, text: format(...args).replace(/\x1b\[[0-9;]*m/g, '').trim() })
}
console.log = forward('dim')
console.warn = forward('warn')
console.error = forward('error')

const mode = process.argv[2] ?? 'info'
const configPath = process.argv[3] ?? 'show.yaml'

async function inspect(): Promise<{ config: ShowConfig | null; problems: string[]; needsAuth: boolean }> {
  const problems: string[] = []
  let config: ShowConfig | null = null

  if (!existsSync(configPath)) problems.push(`There is no ${configPath} in this folder.`)
  else {
    try { config = loadConfig(configPath) } catch (err) { problems.push((err as Error).message) }
  }

  const keys = ['SPOTIFY_CLIENT_ID', 'ELEVENLABS_API_KEY']
  if (config) {
    const provider = config.ai.provider
    keys.push(provider === 'google' ? 'GOOGLE_GENERATIVE_AI_API_KEY' : `${provider.toUpperCase()}_API_KEY`)
  }
  for (const key of keys) {
    if (!process.env[key]) problems.push(`${key} is missing from the .env file.`)
  }

  if (!(await checkAudioPlayer())) problems.push('Install mpg123 or ffmpeg so the host can be heard.')
  if (config?.show.connect_device_name && !(await LibrespotDevice.isAvailable())) {
    problems.push('Install librespot, or remove connect_device_name from show.yaml.')
  }

  return { config, problems, needsAuth: !(await tokensExist()) }
}

async function main(): Promise<void> {
  if (mode === 'get-config') {
    send('config', { config: readSettings(configPath) })
    return
  }
  if (mode === 'save-config') {
    saveSettings(configPath, JSON.parse(await Bun.stdin.text()))
    send('saved', { problems: (await inspect()).problems })
    return
  }

  const { config, problems, needsAuth } = await inspect()

  if (mode === 'info') {
    send('info', {
      problems,
      needsAuth,
      show: config ? { name: config.show.name, host: config.show.host } : null,
      playlists: config?.spotify.groups?.length ? [] : config?.spotify.playlists ?? [],
      groups: config?.spotify.groups?.map(g => ({ id: g.id, name: g.name })) ?? [],
      segments: config?.segments.map(s => ({ id: s.id, trigger: s.trigger, host: s.host ?? config.show.host })) ?? [],
    })
    return
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID
  if (mode === 'auth') {
    if (!clientId) throw new Error('SPOTIFY_CLIENT_ID is missing from the .env file.')
    await runOAuthFlow(clientId)
    send('authorized')
    return
  }

  if (!config || problems.length > 0 || !clientId) throw new Error(problems.join(' '))
  if (needsAuth) throw new Error('Connect Spotify before starting the show.')
  await getValidToken(clientId)

  const radio = new RadioStation(config, clientId, process.env.ELEVENLABS_API_KEY!)
  const hostOf = (id: string) => {
    const current = radio.getSettings()
    return current.segments.find(s => s.id === id)?.host ?? current.show.host
  }

  radio.on('log', entry => send('log', entry))
  radio.on('ready', () => send('ready'))
  radio.on('track', ({ track, next }) => send('track', { track, next }))
  radio.on('progress', progress => send('progress', progress))
  radio.on('pause', () => send('pause'))
  radio.on('resume', () => send('resume'))
  radio.on('group', group => send('group', group))
  radio.on('queue', queue => send('queue', queue))
  radio.on('segment:start', ({ id }) => send('segment:start', { id, host: hostOf(id) }))
  radio.on('segment:done', ({ id, text }) => send('segment:done', { id, text, host: hostOf(id) }))
  radio.on('segment:end', ({ id }) => send('segment:end', { id }))

  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    await radio.stop().catch(() => {})
    process.exit(0)
  }

  const commands: Record<string, (id: string) => Promise<void>> = {
    togglePause: () => radio.togglePause(),
    skip: () => radio.skip(),
    advance: () => radio.advance(),
    restart: () => radio.restartCurrentTrack(),
    playlist: id => radio.jumpToPlaylist(id),
    group: id => radio.jumpToGroup(id),
    segment: id => radio.runSegment(id),
    reload: () => radio.updateConfig(loadConfig(configPath)),
    stop: shutdown,
  }

  const input = createInterface({ input: process.stdin })
  input.on('line', line => {
    try {
      const { name, id } = JSON.parse(line) as { name: string; id?: string }
      commands[name]?.(id ?? '').catch(err => send('log', { level: 'error', text: (err as Error).message }))
    } catch {
      // Ignore malformed input
    }
  })
  input.on('close', shutdown) // the app went away: don't keep playing unattended
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)

  await radio.start()
}

main()
  .then(() => { if (mode !== 'run') process.exit(0) })
  .catch(err => {
    send('fatal', { text: (err as Error).message })
    process.exit(1)
  })
