import type { Segment } from '../../types'
import { CheckField, NumberField, TextField } from './Field'

type Tool = NonNullable<Segment['tools']>[number]
type Options = { name: string; location?: string; url?: string; count?: number }

const nameOf = (tool: Tool) => typeof tool === 'string' ? tool : (tool as { name?: string }).name

/** Weather and news switches. Any other tools in the file are left as they are. */
export function ToolFields({ tools, onChange }: { tools: Tool[]; onChange: (tools: Tool[]) => void }) {
  const find = (name: string) => tools.find(t => nameOf(t) === name)

  const toggle = (name: 'weather' | 'news', on: boolean) => {
    const rest = tools.filter(t => nameOf(t) !== name)
    onChange(on ? [...rest, name as Tool] : rest)
  }

  const option = (name: string, key: keyof Options, value: string | number | undefined) => {
    const current = find(name)!
    const next: Record<string, unknown> = typeof current === 'string' ? { name } : { ...(current as object) }
    if (value === undefined) delete next[key]
    else next[key] = value
    // The short form is just the name; use the long one only when there is an option
    const tool = (Object.keys(next).length > 1 ? next : name) as Tool
    onChange(tools.map(t => nameOf(t) === name ? tool : t))
  }

  const weather = find('weather') as Options | string | undefined
  const news = find('news') as Options | string | undefined

  return (
    <>
      <CheckField label="Include the weather" checked={Boolean(weather)} onChange={on => toggle('weather', on)} />
      {weather && (
        <TextField label="Weather location" hint="Same as the station" optional
          value={typeof weather === 'string' ? '' : weather.location} onChange={v => option('weather', 'location', v)} />
      )}
      <CheckField label="Include news headlines" checked={Boolean(news)} onChange={on => toggle('news', on)} />
      {news && (
        <>
          <TextField label="News feed address (RSS)" hint="Same as the station" optional
            value={typeof news === 'string' ? '' : news.url} onChange={v => option('news', 'url', v)} />
          <NumberField label="Number of headlines" hint="5"
            value={typeof news === 'string' ? undefined : news.count} onChange={v => option('news', 'count', v)} />
        </>
      )}
    </>
  )
}
