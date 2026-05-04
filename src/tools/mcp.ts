import type { MCPClientManager } from '../clients/mcp.js'
import type { ToolFn } from './index.js'

export function createMCPToolFn(
  manager: MCPClientManager,
  serverName: string,
  toolName: string,
  args?: Record<string, unknown>
): ToolFn {
  return async () => {
    const content = await manager.callTool(serverName, toolName, args)
    return { [`mcp.${serverName}.${toolName}`]: content }
  }
}
