import React from 'react'
import { Box, Text, useStdout } from 'ink'
import type { Track } from '../config.js'

interface SegmentState {
  id: string
  generating: boolean
}

interface Props {
  currentTrack: Track | null
  nextTrack: Track | null
  isPaused: boolean
  activeGroup: { id: string; name: string } | null
  segmentState: SegmentState | null
  spinnerFrame: string
}

export function StatusBar({
  currentTrack,
  nextTrack,
  isPaused,
  activeGroup,
  segmentState,
  spinnerFrame,
}: Props) {
  const { stdout } = useStdout()
  const width = stdout?.columns ?? 80
  const divider = '━'.repeat(width)

  const playIcon = isPaused ? '⏸' : '▶'

  let mainLine: React.ReactNode
  if (segmentState) {
    mainLine = (
      <Text>
        <Text color="magenta">{spinnerFrame} </Text>
        <Text color="magenta" bold>[{segmentState.id}]</Text>
        <Text color="gray"> {segmentState.generating ? 'Generating...' : 'Playing'}</Text>
      </Text>
    )
  } else if (currentTrack) {
    const trackLabel = `${playIcon}  ${currentTrack.name}`
    const artistLabel = `${currentTrack.artist}`
    const groupLabel = activeGroup ? activeGroup.name : ''
    // Truncate to fit: track + artist in middle, group right-aligned
    const maxMiddle = width - groupLabel.length - 2
    const middle = `${trackLabel}  ${artistLabel}`
    const truncated = middle.length > maxMiddle ? middle.slice(0, maxMiddle - 1) + '…' : middle
    const padded = truncated.padEnd(maxMiddle)
    mainLine = (
      <Text>
        <Text bold color="white">{padded}</Text>
        <Text color="gray"> {groupLabel}</Text>
      </Text>
    )
  } else {
    mainLine = <Text color="gray">Starting...</Text>
  }

  const nextLine = nextTrack
    ? <Text color="gray">  Next: <Text dimColor>{nextTrack.name}</Text></Text>
    : null

  return (
    <Box flexDirection="column">
      <Text color="blue">{divider}</Text>
      <Box>{mainLine}</Box>
      {nextLine && <Box>{nextLine}</Box>}
      <Text color="blue">{divider}</Text>
    </Box>
  )
}
