import chalk from 'chalk'
import type { RadioStation } from './radio.js'

export function setupControls(radio: RadioStation): () => void {
  if (!process.stdin.isTTY) {
    return () => {}
  }

  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.setEncoding('utf-8')

  let skipCooldown = false

  const onData = async (key: string) => {
    try {
      switch (key) {
        case ' ':
          await radio.togglePause()
          break

        case 'n':
        case 'N':
          if (skipCooldown) break
          skipCooldown = true
          setTimeout(() => { skipCooldown = false }, 2000)
          await radio.skip()
          break

        case 's':
        case 'S':
          if (skipCooldown) break
          skipCooldown = true
          setTimeout(() => { skipCooldown = false }, 2000)
          await radio.advance()
          break

        case '?':
        case 'h':
        case 'H':
          printControls()
          break

        case '^C': // Ctrl+C
        case '\u0003': // Ctrl+C (alternative)
          process.emit('SIGINT', 'SIGINT')
          break
      }
    } catch {
      // Swallow key handler errors so they don't crash the process
    }
  }

  process.stdin.on('data', onData)

  printControls()

  return () => {
    process.stdin.off('data', onData)
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }
}

export function printControls(): void {
  console.log(chalk.dim('\n  Controls: [Space] pause/play  [N] skip  [S] DJ transition  [H] help  [Ctrl+C] quit\n'))
}
