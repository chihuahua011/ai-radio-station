import type { ToolFn, ToolResult } from './index.js'

const DEFAULT_COUNT = 5

function extractCDATA(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#\d+;/g, '')
}

function parseRSS(xml: string): { source: string; headlines: string[] } {
  // Support both RSS 2.0 (<item>) and Atom (<entry>)
  const isAtom = /<feed[\s>]/i.test(xml)
  const itemTag = isAtom ? 'entry' : 'item'

  // Channel/feed title: first <title> before any item/entry
  const beforeItems = xml.split(new RegExp(`<${itemTag}[\\s>]`, 'i'))[0] ?? xml
  const channelTitleMatch = beforeItems.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const source = channelTitleMatch
    ? decodeEntities(extractCDATA(channelTitleMatch[1])).replace(/\s+/g, ' ').trim()
    : 'News'

  // Extract all items
  const itemRegex = new RegExp(`<${itemTag}[^>]*>([\\s\\S]*?)<\\/${itemTag}>`, 'gi')
  const headlines: string[] = []

  for (const match of xml.matchAll(itemRegex)) {
    const itemXml = match[1]
    const titleMatch = itemXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    if (!titleMatch) continue
    const title = decodeEntities(extractCDATA(titleMatch[1])).replace(/\s+/g, ' ').trim()
    if (title) headlines.push(title)
  }

  return { source, headlines }
}

const newsTool: ToolFn = async (ctx) => {
  const url = (ctx.config.url as string | undefined) ?? ctx.show.news_feed
  if (!url) {
    console.warn('[news tool] No feed URL configured. Set show.news_feed or pass url in tool config.')
    return {} as ToolResult
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    console.warn(`[news tool] Invalid feed URL: "${url}"`)
    return {} as ToolResult
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    console.warn(`[news tool] Feed URL rejected: must use http or https (got "${parsedUrl.protocol.slice(0, -1)}")`)
    return {} as ToolResult
  }

  const count = typeof ctx.config.count === 'number' ? ctx.config.count : DEFAULT_COUNT

  const res = await fetch(url, {
    headers: { 'User-Agent': 'ai-radio-station/1.0', Accept: 'application/rss+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`RSS fetch failed: ${res.status} ${res.statusText}`)

  const xml = await res.text()
  const { source, headlines } = parseRSS(xml)
  const top = headlines.slice(0, count)

  if (top.length === 0) {
    console.warn(`[news tool] No headlines found in feed: ${url}`)
    return {} as ToolResult
  }

  const formatted = top.map((h, i) => `${i + 1}. ${h}`).join('\n')

  return {
    'news.source': source,
    'news.headlines': formatted,
    'news.count': top.length,
  }
}

export default newsTool
