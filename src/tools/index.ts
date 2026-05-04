import { resolve } from 'path'
import chalk from 'chalk'
import type { ShowConfig, ToolEntry } from '../config.js'
import type { MCPClientManager } from '../clients/mcp.js'
import weatherTool from './weather.js'
import newsTool from './news.js'
import { createMCPToolFn } from './mcp.js'

export type { ToolEntry }

export type ToolResult = Record<string, string | number>

export interface ToolContext {
  show: {
    name: string
    host: string
    tone: string
    style: string
    language?: string
    location?: string
    news_feed?: string
  }
  /** Extra key/value config from the tool entry (e.g. `{ name: weather, location: "Paris" }`) */
  config: Record<string, unknown>
}

export type ToolFn = (ctx: ToolContext) => Promise<ToolResult>

const BUILTIN_TOOLS: Record<string, ToolFn> = {
  weather: weatherTool,
  news: newsTool,
}

interface ResolvedTool {
  fn: ToolFn
  config: Record<string, unknown>
}

async function resolveToolEntry(entry: ToolEntry, mcpManager?: MCPClientManager): Promise<ResolvedTool | null> {
  if (typeof entry === 'object' && 'mcp' in entry) {
    if (!mcpManager) {
      console.warn(chalk.yellow('[tools] MCP tool referenced but no MCP servers are configured'))
      return null
    }
    const mcpEntry = entry as { mcp: string; tool: string; arguments?: Record<string, unknown> }
    const { mcp: serverName, tool: toolName, arguments: args } = mcpEntry
    return {
      fn: createMCPToolFn(mcpManager, serverName, toolName, args),
      config: {},
    }
  }

  if (typeof entry === 'string') {
    // Custom file path
    if (entry.startsWith('.') || entry.startsWith('/')) {
      const absPath = resolve(process.cwd(), entry)
      const mod = await import(absPath) as { default?: ToolFn }
      if (typeof mod.default !== 'function') {
        console.warn(chalk.yellow(`[tools] ${entry}: default export is not a function`))
        return null
      }
      return { fn: mod.default, config: {} }
    }
    // Built-in name
    const fn = BUILTIN_TOOLS[entry]
    if (!fn) {
      console.warn(chalk.yellow(`[tools] Unknown built-in tool: "${entry}". Available: ${Object.keys(BUILTIN_TOOLS).join(', ')}`))
      return null
    }
    return { fn, config: {} }
  }

  if ('path' in entry) {
    const { path, ...rest } = entry
    const absPath = resolve(process.cwd(), path as string)
    const mod = await import(absPath) as { default?: ToolFn }
    if (typeof mod.default !== 'function') {
      console.warn(chalk.yellow(`[tools] ${path}: default export is not a function`))
      return null
    }
    return { fn: mod.default, config: rest }
  }

  if ('name' in entry) {
    const { name, ...rest } = entry
    const fn = BUILTIN_TOOLS[name as string]
    if (!fn) {
      console.warn(chalk.yellow(`[tools] Unknown built-in tool: "${name}". Available: ${Object.keys(BUILTIN_TOOLS).join(', ')}`))
      return null
    }
    return { fn, config: rest }
  }

  console.warn(chalk.yellow('[tools] Invalid tool entry — must be a string or object with "name" or "path"'))
  return null
}

export async function runTools(
  tools: ToolEntry[] | undefined,
  showConfig: ShowConfig['show'],
  mcpManager?: MCPClientManager
): Promise<ToolResult> {
  if (!tools || tools.length === 0) return {}

  const merged: ToolResult = {}

  for (const entry of tools) {
    let resolved: ResolvedTool | null = null
    try {
      resolved = await resolveToolEntry(entry, mcpManager)
    } catch (err) {
      const label = typeof entry === 'string' ? entry : JSON.stringify(entry)
      console.warn(chalk.yellow(`[tools] Failed to load tool "${label}": ${(err as Error).message}`))
      continue
    }
    if (!resolved) continue

    const ctx: ToolContext = {
      show: {
        name: showConfig.name,
        host: showConfig.host,
        tone: showConfig.tone,
        style: showConfig.style,
        language: showConfig.language,
        location: showConfig.location,
        news_feed: showConfig.news_feed,
      },
      config: resolved.config,
    }

    try {
      const result = await resolved.fn(ctx)
      Object.assign(merged, result)
    } catch (err) {
      const label = typeof entry === 'string' ? entry : JSON.stringify(entry)
      console.warn(chalk.yellow(`[tools] Tool "${label}" failed: ${(err as Error).message}`))
    }
  }

  return merged
}
