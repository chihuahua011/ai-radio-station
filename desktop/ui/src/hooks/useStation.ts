import { useCallback, useEffect, useReducer } from 'react'
import type { Command, Info, LogLevel, StationMessage, Track } from '../types'

export interface LogEntry {
  id: number
  time: Date
  text: string
  level: LogLevel
  host?: string // set for lines the host spoke
}

export type Phase = 'off' | 'starting' | 'live' | 'closing'

interface State {
  info: Info
  phase: Phase
  paused: boolean
  speaking: boolean
  mic: string | null
  track: Track | null
  next: Track | null
  progress: { positionMs: number; durationMs: number }
  activeSource: string | null
  log: LogEntry[]
}

type Line = Omit<LogEntry, 'id'>

type Action =
  | { type: 'info'; info: Info }
  | { type: 'engine'; message: StationMessage; line: Line | null }
  | { type: 'phase'; phase: Phase }
  | { type: 'source'; source: string }

const MAX_LINES = 200
const silent = { speaking: false, mic: null }
const offAir = {
  ...silent,
  phase: 'off' as Phase,
  paused: false,
  track: null,
  next: null,
  progress: { positionMs: 0, durationMs: 0 },
  activeSource: null,
}
const initial: State = { ...offAir, info: {}, log: [] }

/** The log line a message should add, stamped with the time it arrived. */
function lineFor(m: StationMessage): Line | null {
  const time = new Date()
  switch (m.type) {
    case 'segment:done': return { time, level: 'info', text: m.text, host: m.host }
    case 'log': return m.text ? { time, level: m.level, text: m.text } : null
    case 'fatal': return { time, level: 'error', text: m.text }
    case 'stopped': return { time, level: 'dim', text: 'The show has ended.' }
    default: return null
  }
}

function apply(state: State, m: StationMessage): State {
  switch (m.type) {
    case 'ready': return { ...state, phase: 'live' }
    case 'track':
      return {
        ...state, phase: 'live', paused: false, track: m.track, next: m.next,
        progress: { positionMs: 0, durationMs: m.track.duration_ms },
      }
    case 'queue': return { ...state, next: m.next }
    case 'progress': return { ...state, progress: { positionMs: m.positionMs, durationMs: m.durationMs } }
    case 'pause': return { ...state, paused: true }
    case 'resume': return { ...state, paused: false }
    case 'group': return { ...state, activeSource: `group:${m.id}` }
    case 'segment:start': return { ...state, speaking: true, mic: `${m.host} is getting ready` }
    case 'segment:done': return { ...state, speaking: true, mic: `${m.host} is on the mic` }
    case 'segment:end': return { ...state, ...silent }
    // A segment that failed to generate never sends segment:end
    case 'log': return m.level === 'error' ? { ...state, ...silent } : state
    case 'closing': return { ...state, phase: 'closing' }
    case 'stopped': return { ...state, ...offAir }
    default: return state
  }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'info': return { ...state, info: action.info }
    case 'phase': return { ...state, phase: action.phase }
    case 'source': return { ...state, activeSource: action.source }
    case 'engine': {
      const next = apply(state, action.message)
      if (!action.line) return next
      const id = (state.log.at(-1)?.id ?? 0) + 1
      return { ...next, log: [...state.log, { ...action.line, id }].slice(-MAX_LINES) }
    }
  }
}

/** Turns engine messages into state, and offers the actions the window can take. */
export function useStation() {
  const [state, dispatch] = useReducer(reducer, initial)

  const refresh = useCallback(async () => {
    dispatch({ type: 'info', info: await window.radio.info() })
  }, [])

  useEffect(() => {
    const unsubscribe = window.radio.onMessage(message => {
      dispatch({ type: 'engine', message, line: lineFor(message) })
      if (message.type === 'stopped') void refresh()
    })
    void refresh()
    return unsubscribe
  }, [refresh])

  // Pick up edits made to the files while the window was in the background
  useEffect(() => {
    if (state.phase !== 'off') return
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [state.phase, refresh])

  const start = () => {
    dispatch({ type: 'phase', phase: 'starting' })
    void window.radio.start()
  }
  const stop = () => {
    dispatch({ type: 'phase', phase: 'closing' })
    window.radio.command('stop')
  }
  const play = (command: Command, id: string) => {
    window.radio.command(command, id)
    if (command !== 'segment') dispatch({ type: 'source', source: `${command}:${id}` })
  }

  return { ...state, refresh, start, stop, play }
}

export type Station = ReturnType<typeof useStation>
