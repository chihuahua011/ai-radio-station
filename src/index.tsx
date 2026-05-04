#!/usr/bin/env bun
import React from 'react'
import chalk from 'chalk'
import { render } from 'ink'
import { loadConfig } from './config.js'
import { runOAuthFlow, getValidToken, tokensExist } from './auth/spotify.js'
import { SpotifyClient } from './clients/spotify.js'
import { LibrespotDevice } from './connect/librespot.js'
import { RadioStation } from './radio.js'
import { checkAudioPlayer } from './audio.js'
import { App } from './ui/App.js'
import { NowPlayingManager } from './nowplaying.js'
import type { Track, ShowConfig } from './config.js'

interface Args {
  config: string
  auth: boolean
  listDevices: boolean
  device?: string
  help: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    config: 'show.yaml',
    auth: false,
    listDevices: false,
    device: undefined,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--auth') args.auth = true
    else if (arg === '--list-devices') args.listDevices = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--config' || arg === '-c') args.config = argv[++i] ?? args.config
    else if (arg === '--device' || arg === '-d') args.device = argv[++i]
    else if (arg.startsWith('--config=')) args.config = arg.slice(9)
    else if (arg.startsWith('--device=')) args.device = arg.slice(9)
  }

  return args
}

function printHelp(): void {
  console.log(`
${chalk.bold('ai-radio-station')} — AI-powered radio CLI

${chalk.bold('Usage:')}
  bun run src/index.ts [options]

${chalk.bold('Options:')}
  --config <path>     Path to show YAML config (default: show.yaml)
  --auth              Authenticate with Spotify
  --list-devices      List available Spotify Connect devices
  --device <name>     Target a specific Spotify Connect device by name or ID
  --help, -h          Show this help

${chalk.bold('Interactive controls (while running):')}
  [Space]   Pause / resume
  [N]       Skip to next song
  [H]       Show controls
  [Ctrl+C]  Stop the show

${chalk.bold('First time setup:')}
  1. Copy .env.example to .env and fill in your API keys
  2. Run: bun run src/index.ts --auth
  3. Edit show.yaml with your playlists and show config
  4. Run: bun run src/index.ts

${chalk.bold('Environment variables:')}
  SPOTIFY_CLIENT_ID         Required — from Spotify Developer Dashboard
  ELEVENLABS_API_KEY        Required — from ElevenLabs
  ANTHROPIC_API_KEY         Required if ai.provider = "anthropic"
  OPENAI_API_KEY            Required if ai.provider = "openai"
  GOOGLE_GENERATIVE_AI_API_KEY  Required if ai.provider = "google"
`)
}

function requireEnv(name: string): string {
  const val = process.env[name]
  if (!val) throw new Error(`Missing required environment variable: ${name}`)
  return val
}

function getProviderEnvVar(provider: string): string {
  const map: Record<string, string> = {
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  }
  return map[provider] ?? `${provider.toUpperCase()}_API_KEY`
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    printHelp()
    process.exit(0)
  }

  // Validate core env vars
  const spotifyClientId = process.env.SPOTIFY_CLIENT_ID
  if (!spotifyClientId) {
    console.error(chalk.red('Missing SPOTIFY_CLIENT_ID environment variable.'))
    console.error(chalk.dim('Copy .env.example to .env and fill in your credentials.'))
    process.exit(1)
  }

  // --auth subcommand
  if (args.auth) {
    console.log(chalk.bold('Authenticating with Spotify...'))
    try {
      await runOAuthFlow(spotifyClientId)
      console.log(chalk.green('✓ Authentication successful! Tokens saved to ~/.ai-radio/spotify-tokens.json'))
    } catch (err) {
      console.error(chalk.red('Authentication failed:'), (err as Error).message)
      process.exit(1)
    }
    return
  }

  // Check tokens exist for all other commands
  if (!(await tokensExist())) {
    console.error(chalk.red('Not authenticated with Spotify.'))
    console.error(chalk.dim('Run: bun run src/index.ts --auth'))
    process.exit(1)
  }

  const elevenLabsApiKey = process.env.ELEVENLABS_API_KEY
  if (!elevenLabsApiKey) {
    console.error(chalk.red('Missing ELEVENLABS_API_KEY environment variable.'))
    process.exit(1)
  }

  // --list-devices subcommand
  if (args.listDevices) {
    console.log(chalk.bold('Available Spotify Connect devices:\n'))
    try {
      const spotify = new SpotifyClient(spotifyClientId)
      const devices = await spotify.getDevices()
      if (devices.length === 0) {
        console.log(chalk.dim('No active devices found. Open Spotify on a device first.'))
      } else {
        for (const d of devices) {
          const active = d.is_active ? chalk.green(' (active)') : ''
          console.log(`  ${chalk.bold(d.name)}${active}`)
          console.log(chalk.dim(`    ID: ${d.id}  Type: ${d.type}`))
        }
      }
    } catch (err) {
      console.error(chalk.red('Failed to get devices:'), (err as Error).message)
      process.exit(1)
    }
    return
  }

  // Main radio mode
  let config: ShowConfig
  try {
    config = loadConfig(args.config)
  } catch (err) {
    console.error(chalk.red((err as Error).message))
    process.exit(1)
  }

  // Validate AI provider key
  const providerEnvVar = getProviderEnvVar(config.ai.provider)
  if (!process.env[providerEnvVar]) {
    console.error(chalk.red(`Missing ${providerEnvVar} for AI provider "${config.ai.provider}".`))
    process.exit(1)
  }

  // Verify Spotify connection
  try {
    await getValidToken(spotifyClientId)
  } catch (err) {
    console.error(chalk.red((err as Error).message))
    process.exit(1)
  }

  // Check audio player
  const audioAvailable = await checkAudioPlayer()
  if (!audioAvailable) {
    console.warn(chalk.yellow('⚠ No audio player found. TTS segments will be generated but not played.'))
    console.warn(chalk.dim('  Install mpg123 or ffmpeg (ffplay) for audio playback.'))
  }

  // Check librespot if connect_device_name is configured
  if (config.show.connect_device_name) {
    const librespotAvailable = await LibrespotDevice.isAvailable()
    if (!librespotAvailable) {
      console.error(chalk.red(`⚠ connect_device_name is set but librespot is not installed.`))
      console.error(chalk.dim('  Install it with: brew install librespot'))
      console.error(chalk.dim('  Or remove connect_device_name from show.yaml to use an existing Spotify device.'))
      process.exit(1)
    }
  }

  // Resolve device ID if name given
  let targetDeviceId: string | undefined
  if (args.device) {
    try {
      const spotify = new SpotifyClient(spotifyClientId)
      const devices = await spotify.getDevices()
      const match = devices.find(
        d => d.name === args.device || d.id === args.device
      )
      if (!match) {
        console.error(chalk.red(`Device "${args.device}" not found. Run --list-devices to see available devices.`))
        process.exit(1)
      }
      targetDeviceId = match.id ?? undefined
    } catch (err) {
      console.error(chalk.red('Failed to resolve device:'), (err as Error).message)
      process.exit(1)
    }
  }

  const radio = new RadioStation(config, spotifyClientId, elevenLabsApiKey, targetDeviceId)

  // macOS Now Playing + menu bar integration (no-op on other platforms or if binary not built)
  const nowPlaying = new NowPlayingManager()
  await nowPlaying.start()

  // Track state for menu rebuilds
  let menuTrack: Track | null = null
  let menuIsPaused = false

  function sendMenuUpdate() {
    nowPlaying.updateMenu({
      nowPlayingLabel: menuTrack ? `${menuTrack.name} — ${menuTrack.artist}` : null,
      isPaused: menuIsPaused,
      groups: config.spotify.groups?.map(g => ({ id: g.id, name: g.name })) ?? [],
      playlists: config.spotify.playlists ?? [],
      segments: config.segments.map(s => ({ id: s.id, name: s.id })),
    })
  }

  radio.on('ready', () => sendMenuUpdate())

  radio.on('track', ({ track }) => {
    menuTrack = track
    menuIsPaused = false
    nowPlaying.updateTrack(track)
    nowPlaying.updatePlayback('playing')
    sendMenuUpdate()
  })
  radio.on('pause', () => {
    menuIsPaused = true
    nowPlaying.updatePlayback('paused')
    sendMenuUpdate()
  })
  radio.on('resume', () => {
    menuIsPaused = false
    nowPlaying.updatePlayback('playing')
    sendMenuUpdate()
  })

  const { waitUntilExit, unmount } = render(
    <App radio={radio} config={config} />,
    { exitOnCtrlC: false }
  )

  radio.start().catch(err => {
    console.error(chalk.red('Fatal error:'), (err as Error).message)
    process.exit(1)
  })

  nowPlaying.on('command', async (cmd) => {
    if (cmd.name === 'togglePlayPause') await radio.togglePause()
    else if (cmd.name === 'nextTrack') await radio.skip()
    else if (cmd.name === 'previousTrack') await radio.restartCurrentTrack()
    else if (cmd.name === 'advance') await radio.advance()
    else if (cmd.name === 'jumpToGroup') await radio.jumpToGroup(cmd.groupId)
    else if (cmd.name === 'jumpToPlaylist') await radio.jumpToPlaylist(cmd.playlistId)
    else if (cmd.name === 'runSegment') await radio.runSegment(cmd.segmentId)
    else if (cmd.name === 'quit') { unmount(); await nowPlaying.stop(); process.exit(0) }
  })

  await waitUntilExit()
  await nowPlaying.stop()
  process.exit(0)
}

main().catch(err => {
  console.error(chalk.red('Unexpected error:'), err)
  process.exit(1)
})
