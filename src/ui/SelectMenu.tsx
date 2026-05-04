import React, { useState } from 'react'
import { Box, Text, useInput } from 'ink'

export interface SelectItem {
  label: string
  value: string
}

interface Props {
  title: string
  items: SelectItem[]
  onSelect: (value: string) => void
  onCancel: () => void
}

export function SelectMenu({ title, items, onSelect, onCancel }: Props) {
  const [cursor, setCursor] = useState(0)

  useInput((_, key) => {
    if (key.upArrow) {
      setCursor(c => Math.max(0, c - 1))
    } else if (key.downArrow) {
      setCursor(c => Math.min(items.length - 1, c + 1))
    } else if (key.return) {
      if (items.length > 0) onSelect(items[cursor].value)
    } else if (key.escape) {
      onCancel()
    }
  })

  return (
    <Box flexDirection="column" paddingY={1}>
      <Text bold color="cyan">{title}</Text>
      {items.map((item, i) => (
        <Box key={item.value}>
          <Text color={i === cursor ? 'cyan' : undefined}>
            {i === cursor ? '▸ ' : '  '}
            {item.label}
          </Text>
        </Box>
      ))}
      {items.length === 0 && <Text color="gray">  (none available)</Text>}
    </Box>
  )
}
