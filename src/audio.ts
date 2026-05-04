type AudioPlayer = 'afplay' | 'mpg123' | 'ffplay'

let cachedPlayer: AudioPlayer | null = null

async function whichExists(cmd: string): Promise<boolean> {
  try {
    const proc = Bun.spawn(['which', cmd], { stdout: 'ignore', stderr: 'ignore' })
    const code = await proc.exited
    return code === 0
  } catch {
    return false
  }
}

async function resolvePlayer(): Promise<AudioPlayer> {
  if (process.platform === 'darwin') return 'afplay'
  if (await whichExists('mpg123')) return 'mpg123'
  if (await whichExists('ffplay')) return 'ffplay'
  throw new Error(
    'No audio player found. Install mpg123 or ffplay (ffmpeg) to play TTS segments.'
  )
}

export async function checkAudioPlayer(): Promise<boolean> {
  try {
    cachedPlayer = await resolvePlayer()
    return true
  } catch {
    return false
  }
}

export async function playAudio(filePath: string): Promise<void> {
  if (!cachedPlayer) {
    cachedPlayer = await resolvePlayer()
  }

  const args: string[] =
    cachedPlayer === 'ffplay'
      ? ['ffplay', '-nodisp', '-autoexit', '-loglevel', 'quiet', filePath]
      : [cachedPlayer, filePath]

  const proc = Bun.spawn(args, { stdout: 'ignore', stderr: 'ignore' })
  const exitCode = await proc.exited

  if (exitCode !== 0) {
    throw new Error(`Audio player "${cachedPlayer}" exited with code ${exitCode}`)
  }
}
