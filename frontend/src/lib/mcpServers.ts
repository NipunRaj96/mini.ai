/**
 * MCP servers API: CRUD, used by the agent console's MCP picker and the
 * Settings page's MCP Servers section. Thin apiFetch wrappers, no extra
 * state/caching here, mirroring agents.ts's style.
 */
import { apiFetch } from './api'

export type ToolPolicy = 'ask' | 'auto'
export type ToolMode = ToolPolicy | 'deny'

export interface McpServer {
  id: string
  name: string
  connection_url: string
  has_token: boolean
  is_active: boolean
  tool_policy: ToolPolicy
  tool_overrides: Record<string, ToolMode>
  tool_count: number | null
  created_at: string
}

export interface McpTool {
  name: string
  description: string
}

export interface McpTestResult {
  ok: boolean
  tools: McpTool[]
  error: string | null
}

export function listMcpServers(): Promise<McpServer[]> {
  return apiFetch<McpServer[]>('/api/v1/mcp-servers')
}

export function addMcpServer(name: string, connectionUrl: string, token?: string): Promise<McpServer> {
  return apiFetch<McpServer>('/api/v1/mcp-servers', {
    method: 'POST',
    body: JSON.stringify({ name, connection_url: connectionUrl, token: token || undefined }),
  })
}

export function updateMcpServer(
  id: string,
  updates: Partial<{ name: string; connection_url: string; token: string; is_active: boolean; tool_policy: ToolPolicy; tool_overrides: Record<string, ToolMode> }>,
): Promise<McpServer> {
  return apiFetch<McpServer>(`/api/v1/mcp-servers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  })
}

export function testMcpServer(id: string): Promise<McpTestResult> {
  return apiFetch<McpTestResult>(`/api/v1/mcp-servers/${id}/test`, { method: 'POST' })
}

export function deleteMcpServer(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/mcp-servers/${id}`, { method: 'DELETE' })
}
