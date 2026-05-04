import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import chalk from 'chalk'
import type { McpServerConfig } from '../config.js'

export class MCPClientManager {
  private servers: McpServerConfig[]
  private clients = new Map<string, Client>()

  constructor(servers: McpServerConfig[]) {
    this.servers = servers
  }

  private async connect(serverName: string): Promise<Client> {
    const existing = this.clients.get(serverName)
    if (existing) return existing

    const serverConfig = this.servers.find(s => s.name === serverName)
    if (!serverConfig) {
      const available = this.servers.map(s => s.name).join(', ') || 'none'
      throw new Error(`MCP server "${serverName}" not found in config. Available: ${available}`)
    }

    const transport = new SSEClientTransport(new URL(serverConfig.url))
    const client = new Client({ name: 'ai-radio-station', version: '0.1.0' })

    await client.connect(transport)
    this.clients.set(serverName, client)
    console.log(chalk.dim(`[mcp] Connected to "${serverName}" (${serverConfig.url})`))

    return client
  }

  async callTool(
    serverName: string,
    toolName: string,
    args?: Record<string, unknown>
  ): Promise<string> {
    const client = await this.connect(serverName)

    const result = await client.callTool({ name: toolName, arguments: args ?? {} })

    // Extract text content from the response
    const parts: string[] = []
    const content = result.content as Array<{ type: string; text?: string }>
    for (const item of content) {
      if (item.type === 'text' && item.text != null) {
        parts.push(item.text)
      }
    }
    return parts.join('\n')
  }

  async disconnect(): Promise<void> {
    for (const [name, client] of this.clients) {
      try {
        await client.close()
        console.log(chalk.dim(`[mcp] Disconnected from "${name}"`))
      } catch {
        // Ignore errors on shutdown
      }
    }
    this.clients.clear()
  }
}
