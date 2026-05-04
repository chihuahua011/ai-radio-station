import React, { useState, useEffect } from 'react'
import { Box, useInput, useApp, useAnimation } from 'ink'
import type { RadioStation, LogLevel } from '../radio.js'
import type { ShowConfig, Track } from '../config.js'
import { LogFeed } from './LogFeed.js'
import type { LogEntry } from './LogFeed.js'
import { StatusBar } from './StatusBar.js'
import { SelectMenu } from './SelectMenu.js'
import type { SelectItem } from './SelectMenu.js'
import { ControlsBar } from './ControlsBar.js'

interface Props {
  radio: RadioStation
  config: ShowConfig
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

type ActiveMenu = 'group' | 'playlist' | 'segment' | null

let nextEntryId = 1

export function App({ radio, config }: Props) {
  const { exit } = useApp()

  const [entries, setEntries] = useState<LogEntry[]>([])
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null)
  const [nextTrack, setNextTrack] = useState<Track | null>(null)
  const [isPaused, setIsPaused] = useState(false)
  const [activeGroup, setActiveGroup] = useState<{ id: string; name: string } | null>(null)
  const [segmentState, setSegmentState] = useState<{ id: string; generating: boolean } | null>(null)
  const [activeMenu, setActiveMenu] = useState<ActiveMenu>(null)
  const [menuItems, setMenuItems] = useState<SelectItem[]>([])
  const [menuTitle, setMenuTitle] = useState('')

  const animation = useAnimation({ interval: 80 })
  const spinnerFrame = SPINNER_FRAMES[animation.frame % SPINNER_FRAMES.length]

  function addEntry(level: LogLevel, text: string) {
    setEntries(prev => [...prev, { id: nextEntryId++, level, text }])
  }

  useEffect(() => {
    const onLog = ({ level, text }: { level: LogLevel; text: string }) => addEntry(level, text)
    const onTrack = ({ track, next }: { track: Track; next: Track | null }) => {
      setCurrentTrack(track)
      setNextTrack(next)
      setSegmentState(null)
    }
    const onPause = () => setIsPaused(true)
    const onResume = () => setIsPaused(false)
    const onSegmentStart = ({ id }: { id: string }) => setSegmentState({ id, generating: true })
    const onSegmentDone = ({ id, text, preGenerated }: { id: string; text: string; preGenerated: boolean }) => {
      setSegmentState({ id, generating: false })
      addEntry('segment', `[${id}] ${text}${preGenerated ? ' (pre-generated)' : ''}`)
    }
    const onSegmentEnd = () => {
      setSegmentState(null)
    }
    const onGroup = ({ id, name }: { id: string; name: string }) => {
      setActiveGroup({ id, name })
      addEntry('info', `Group: ${name}`)
    }
    const onReady = () => addEntry('success', 'Radio station ready')

    radio.on('log', onLog)
    radio.on('track', onTrack)
    radio.on('pause', onPause)
    radio.on('resume', onResume)
    radio.on('segment:start', onSegmentStart)
    radio.on('segment:done', onSegmentDone)
    radio.on('segment:end', onSegmentEnd)
    radio.on('group', onGroup)
    radio.on('ready', onReady)

    return () => {
      radio.off('log', onLog)
      radio.off('track', onTrack)
      radio.off('pause', onPause)
      radio.off('resume', onResume)
      radio.off('segment:start', onSegmentStart)
      radio.off('segment:done', onSegmentDone)
      radio.off('segment:end', onSegmentEnd)
      radio.off('group', onGroup)
      radio.off('ready', onReady)
    }
  }, [radio])

  // SIGINT handler — exit cleanly (raw mode sends \x03, not SIGINT)
  useEffect(() => {
    // Fallback for non-raw environments (e.g. piped stdin)
    const handler = () => forceQuit()
    process.on('SIGINT', handler)
    process.on('SIGTERM', handler)
    return () => {
      process.off('SIGINT', handler)
      process.off('SIGTERM', handler)
    }
  }, [])

  function forceQuit() {
    // Give Spotify ~5s to pause, then hard exit regardless
    const timeout = setTimeout(() => process.exit(0), 5000)
    timeout.unref()
    radio.stop().catch(() => {}).finally(() => process.exit(0))
  }

  function openGroupMenu() {
    const groups = radio.getGroups()
    if (groups.length === 0) return
    setMenuTitle('Switch Group')
    setMenuItems(groups.map(g => ({ label: g.name, value: g.id })))
    setActiveMenu('group')
  }

  function openPlaylistMenu() {
    const playlists = radio.getPlaylists()
    if (playlists.length === 0) return
    setMenuTitle('Switch Playlist')
    setMenuItems(playlists.map(p => ({ label: p.name || p.id, value: p.id })))
    setActiveMenu('playlist')
  }

  function openSegmentMenu() {
    const segments = radio.getSegments()
    if (segments.length === 0) return
    setMenuTitle('Run Segment')
    setMenuItems(segments.map(s => ({ label: s.id, value: s.id })))
    setActiveMenu('segment')
  }

  function handleMenuSelect(value: string) {
    setActiveMenu(null)
    if (activeMenu === 'group') {
      radio.jumpToGroup(value).catch(err => addEntry('error', `Group switch error: ${(err as Error).message}`))
    } else if (activeMenu === 'playlist') {
      radio.jumpToPlaylist(value).catch(err => addEntry('error', `Playlist switch error: ${(err as Error).message}`))
    } else if (activeMenu === 'segment') {
      radio.runSegment(value).catch(err => addEntry('error', `Segment error: ${(err as Error).message}`))
    }
  }

  function handleMenuCancel() {
    setActiveMenu(null)
  }

  useInput((input, key) => {
    // Ctrl+C: Ink parses it as input='c' with key.ctrl=true (not raw \x03)
    if (key.ctrl && input === 'c') {
      forceQuit()
      return
    }
    // Q as a reliable fallback quit (works even if Ctrl+C has issues)
    if (input.toLowerCase() === 'q') {
      forceQuit()
      return
    }
    // When a menu is open, navigation is handled by SelectMenu — only handle Esc here as fallback
    if (activeMenu) {
      if (key.escape) setActiveMenu(null)
      return
    }
    if (input === ' ') {
      radio.togglePause().catch(err => addEntry('error', `Pause error: ${(err as Error).message}`))
    } else if (input.toLowerCase() === 'n') {
      radio.skip().catch(err => addEntry('error', `Skip error: ${(err as Error).message}`))
    } else if (input.toLowerCase() === 's') {
      radio.advance().catch(err => addEntry('error', `Advance error: ${(err as Error).message}`))
    } else if (input.toLowerCase() === 'g') {
      if (radio.isInGroupMode()) openGroupMenu()
    } else if (input.toLowerCase() === 't') {
      if (!radio.isInGroupMode()) openPlaylistMenu()
    } else if (input.toLowerCase() === 'r') {
      openSegmentMenu()
    }
  })

  const isGroupMode = (config.spotify.groups?.length ?? 0) > 0

  return (
    <Box flexDirection="column">
      <LogFeed entries={entries} />
      {activeMenu ? (
        <SelectMenu
          title={menuTitle}
          items={menuItems}
          onSelect={handleMenuSelect}
          onCancel={handleMenuCancel}
        />
      ) : (
        <StatusBar
          currentTrack={currentTrack}
          nextTrack={nextTrack}
          isPaused={isPaused}
          activeGroup={activeGroup}
          segmentState={segmentState}
          spinnerFrame={spinnerFrame}
        />
      )}
      <ControlsBar menuActive={activeMenu !== null} isGroupMode={isGroupMode} />
    </Box>
  )
}
