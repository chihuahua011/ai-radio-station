import styles from './Tabs.module.scss'

export type Tab = 'log' | 'music' | 'segments'

export function Tabs({ active, onSelect, musicLabel }: { active: Tab; onSelect: (tab: Tab) => void; musicLabel: string }) {
  const tabs: Array<[Tab, string]> = [['log', 'On air log'], ['music', musicLabel], ['segments', 'Segments']]

  return (
    <nav className={styles.tabs} role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={active === id} className={styles.tab} onClick={() => onSelect(id)}>
          {label}
        </button>
      ))}
    </nav>
  )
}
