import React from 'react'
import { Box, Text } from 'ink'

interface Props {
  menuActive: boolean
  isGroupMode: boolean
}

const BASE_HINTS = [
  { key: 'Space', desc: 'pause/resume' },
  { key: 'N', desc: 'skip' },
  { key: 'S', desc: 'DJ transition' },
  { key: 'R', desc: 'run segment' },
  { key: 'Q / Ctrl+C', desc: 'quit' },
]

const GROUP_HINT = { key: 'G', desc: 'switch group' }
const PLAYLIST_HINT = { key: 'T', desc: 'switch playlist' }

const MENU_HINTS = [
  { key: '↑↓', desc: 'navigate' },
  { key: 'Enter', desc: 'select' },
  { key: 'Esc', desc: 'cancel' },
]

export function ControlsBar({ menuActive, isGroupMode }: Props) {
  if (menuActive) {
    const hints = MENU_HINTS
    return (
      <Box>
        {hints.map((h) => (
          <Box key={h.key} marginRight={2}>
            <Text bold color="cyan">[{h.key}]</Text>
            <Text color="gray"> {h.desc}</Text>
          </Box>
        ))}
      </Box>
    )
  }

  const modeHint = isGroupMode ? GROUP_HINT : PLAYLIST_HINT
  const hints = [BASE_HINTS[0], BASE_HINTS[1], BASE_HINTS[2], modeHint, BASE_HINTS[3], BASE_HINTS[4]]

  return (
    <Box>
      {hints.map((h) => (
        <Box key={h.key} marginRight={2}>
          <Text bold color="cyan">[{h.key}]</Text>
          <Text color="gray"> {h.desc}</Text>
        </Box>
      ))}
    </Box>
  )
}
