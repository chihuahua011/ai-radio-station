import React from 'react'
import { Static, Box, Text } from 'ink'
import type { LogLevel } from '../radio.js'

export interface LogEntry {
  id: number
  level: LogLevel
  text: string
}

interface Props {
  entries: LogEntry[]
}

const LEVEL_ICON: Record<LogLevel, string> = {
  dim:     '·',
  info:    '♪',
  success: '✓',
  warn:    '⚠',
  error:   '✗',
  segment: '🎙',
}

const LEVEL_COLOR: Record<LogLevel, string | undefined> = {
  dim:     'gray',
  info:    'cyan',
  success: 'green',
  warn:    'yellow',
  error:   'red',
  segment: 'magenta',
}

export function LogFeed({ entries }: Props) {
  return (
    <Static items={entries}>
      {(entry) => (
        <Box key={entry.id}>
          <Text color={LEVEL_COLOR[entry.level]}>
            {LEVEL_ICON[entry.level]} {entry.text}
          </Text>
        </Box>
      )}
    </Static>
  )
}
