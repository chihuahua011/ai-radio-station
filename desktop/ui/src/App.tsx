import { useState } from 'react'
import { useStation } from './hooks/useStation'
import { Header } from './components/Header/Header'
import { NowPlaying } from './components/NowPlaying/NowPlaying'
import { Transport } from './components/Transport/Transport'
import { SetupPanel } from './components/SetupPanel/SetupPanel'
import { Tabs, type Tab } from './components/Tabs/Tabs'
import { OnAirLog } from './components/OnAirLog/OnAirLog'
import { SourceList } from './components/SourceList/SourceList'
import { Footer } from './components/Footer/Footer'
import { Settings } from './components/Settings/Settings'

export function App() {
  const station = useStation()
  const [tab, setTab] = useState<Tab>('log')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const { info, phase } = station
  const on = phase !== 'off'
  const grouped = Boolean(info.groups?.length)
  const locked = phase !== 'live' || station.speaking

  const sources = (grouped ? info.groups! : info.playlists ?? []).map(s => ({
    command: grouped ? 'group' as const : 'playlist' as const,
    id: s.id,
    label: s.name || s.id,
  }))
  const segments = (info.segments ?? []).map(s => ({
    command: 'segment' as const,
    id: s.id,
    label: s.id.replaceAll('_', ' '),
    detail: s.host,
  }))

  return (
    <>
      <Header station={station} onSettings={() => setSettingsOpen(true)} />
      <NowPlaying station={station} />
      {on ? <Transport station={station} /> : <SetupPanel station={station} />}
      <Tabs active={tab} onSelect={setTab} musicLabel={grouped ? 'Genre blocks' : 'Playlists'} />
      <main>
        {/* The log stays mounted so it can keep its scroll position */}
        <OnAirLog entries={station.log} hidden={tab !== 'log'} />
        {tab === 'music' && <SourceList items={sources} active={station.activeSource} disabled={locked} onPlay={station.play} />}
        {tab === 'segments' && <SourceList items={segments} active={null} disabled={locked} onPlay={station.play} />}
      </main>
      <Footer station={station} />
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} onSaved={station.refresh} />}
    </>
  )
}
