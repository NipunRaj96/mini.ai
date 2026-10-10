/**
 * Chat + keys API: conversations, messages, and the streaming send.
 * Thin wrappers over apiFetch/streamSSE — no extra state or caching here,
 * that lives in the Home page that calls these.
 */
import { apiFetch } from './api'
import { streamSSE } from './sse'

export type Provider =
  | 'google_ai_studio'
  | 'groq'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'tavily'
  | 'huggingface'

export const PROVIDER_LABELS: Record<Provider, string> = {
  google_ai_studio: 'Google AI Studio',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  tavily: 'Tavily',
  huggingface: 'Hugging Face',
}

export interface ApiKey {
  id: string
  provider: Provider
  label: string
  masked_key: string
  is_active: boolean
  created_at: string
}

export interface Conversation {
  id: string
  title: string | null
  updated_at: string
  /** A routine run landed here since the user last opened it. */
  has_unread?: boolean
}

export type ToolStatus = 'running' | 'ok' | 'failed' | 'denied'

/** One persisted step of an assistant message's tool use. */
export interface ToolTraceEntry {
  name: string
  arguments: Record<string, unknown>
  status: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  provider: Provider | null
  model: string | null
  request_group_id: string | null
  /** An agent's name, or "Verdict" for the judge; none for a plain model answer. */
  label?: string | null
  tool_trace?: ToolTraceEntry[] | null
  created_at: string
}

export interface Target {
  provider: Provider
  model: string
}

/** One tagged agent -- mirrors the backend's AgentTarget. provider/model are
 * omitted when the agent should run on its own default model. Snake_case to
 * match the wire body exactly. */
export interface AgentTarget {
  agent_id: string
  provider?: Provider
  model?: string
}

export function listKeys(): Promise<ApiKey[]> {
  return apiFetch<ApiKey[]>('/api/v1/keys')
}

export function listConversations(): Promise<Conversation[]> {
  return apiFetch<Conversation[]>('/api/v1/chat/conversations')
}

export async function createConversation(): Promise<Conversation> {
  // The create endpoint's response is {id, title, created_at} -- no
  // updated_at (that's only on the list endpoint's ConversationSummary).
  // Synthesize it from created_at, which is factually correct for a
  // brand-new conversation, so callers always get a real Conversation.
  const created = await apiFetch<{ id: string; title: string | null; created_at: string }>(
    '/api/v1/chat/conversations',
    { method: 'POST' },
  )
  return { id: created.id, title: created.title, updated_at: created.created_at }
}

export function deleteConversation(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/chat/conversations/${id}`, { method: 'DELETE' })
}

export function listMessages(conversationId: string): Promise<ChatMessage[]> {
  return apiFetch<ChatMessage[]>(`/api/v1/chat/conversations/${conversationId}/messages`)
}

export async function branchConversation(conversationId: string, messageId: string): Promise<Conversation> {
  const created = await apiFetch<{ id: string; title: string | null; created_at: string }>(
    `/api/v1/chat/conversations/${conversationId}/branch`,
    { method: 'POST', body: JSON.stringify({ message_id: messageId }) },
  )
  return { id: created.id, title: created.title, updated_at: created.created_at }
}

/** Answers a paused tool call. 404 means it already expired (5 min) or never existed. */
export function decideApproval(approvalId: string, approved: boolean): Promise<void> {
  return apiFetch<void>(`/api/v1/chat/approvals/${approvalId}`, {
    method: 'POST',
    body: JSON.stringify({ approved }),
  })
}

export interface DeltaData {
  provider: Provider
  model: string
  label?: string | null
  text: string
}

/** One target failed mid-turn; `message` is already plain English. */
export interface TargetErrorData {
  provider: Provider
  model: string
  label?: string | null
  message: string
}

export interface DoneData {
  conversation_id: string
}

/** Key that routes a delta to its block: provider+model, plus the agent's name when
 * one is speaking, so two agents on the same model stay in separate blocks. Two plain
 * targets sharing a (provider, model) pair still collapse into one combined stream. */
export function targetKey(provider: string, model: string, label?: string | null): string {
  return `${label ? `${label}::` : ''}${provider}::${model}`
}

export interface SendMessageOptions {
  targets?: Target[]
  agentTargets?: AgentTarget[]
  synthesize?: boolean
  useDocs?: boolean
  useWebSearch?: boolean
  useDeepResearch?: boolean
  /** Scopes use_docs' search to these document ids (the sidebar's Docs
   * checklist) -- mirrors the backend's SendMessageRequest.document_ids. */
  documentIds?: string[]
  /** Offer tools from the user's active MCP servers. */
  useMcp?: boolean
  /** Let the model hand sub-tasks to the user's deployed agents. */
  useAgents?: boolean
}

/** One round of the backend's bounded deep-research loop (see
 * app/modules/chat/deep_research.py's DeepResearchStep) -- streamed live via
 * `event: research_step`, interleaved before the final answer's deltas. */
export interface ResearchStepData {
  round: number
  query: string
  sources_found: string[]
}

/** One agentic tool call the model made mid-turn -- streamed live via
 * `event: tool_call`. `arguments` is opaque JSON (shape depends on the tool),
 * so consumers read out of it defensively. A non-null `approval_id` means the
 * backend is paused until decideApproval() answers it. */
export interface ToolCallData {
  name: string
  arguments: Record<string, unknown>
  provider?: Provider
  model?: string
  call_id?: string
  approval_id?: string | null
}

export interface ToolResultData {
  call_id: string
  status: Exclude<ToolStatus, 'running'>
}

export function sendMessage(
  conversationId: string,
  content: string,
  options: SendMessageOptions,
  onDelta: (data: DeltaData) => void,
  onDone: (data: DoneData) => void,
  onResearchStep?: (data: ResearchStepData) => void,
  onToolCall?: (data: ToolCallData) => void,
  onToolResult?: (data: ToolResultData) => void,
  onTargetError?: (data: TargetErrorData) => void,
  signal?: AbortSignal,
): Promise<void> {
  // Lean body, mirroring the backend's optional fields -- an empty/omitted
  // key for the kind of target not in play, never `targets: []` alongside
  // `agent_targets`, since a single request carries one kind or a deliberate
  // mix of both (see chat/router.py's _send_multi_agent_message).
  const body: {
    content: string
    targets?: Target[]
    agent_targets?: AgentTarget[]
    synthesize?: boolean
    use_docs?: boolean
    use_web_search?: boolean
    use_deep_research?: boolean
    document_ids?: string[]
    use_mcp?: boolean
    use_agents?: boolean
  } = { content }
  if (options.targets?.length) body.targets = options.targets
  if (options.agentTargets?.length) body.agent_targets = options.agentTargets
  if (options.synthesize) body.synthesize = true
  if (options.useDocs) body.use_docs = true
  if (options.useWebSearch) body.use_web_search = true
  if (options.useDeepResearch) body.use_deep_research = true
  if (options.documentIds?.length) body.document_ids = options.documentIds
  if (options.useMcp) body.use_mcp = true
  if (options.useAgents) body.use_agents = true

  return streamSSE(
    `/api/v1/chat/conversations/${conversationId}/messages`,
    body,
    (event, data) => {
      if (event === 'delta') onDelta(JSON.parse(data) as DeltaData)
      else if (event === 'done') onDone(JSON.parse(data) as DoneData)
      else if (event === 'research_step' && onResearchStep) onResearchStep(JSON.parse(data) as ResearchStepData)
      else if (event === 'tool_call' && onToolCall) onToolCall(JSON.parse(data) as ToolCallData)
      else if (event === 'tool_result' && onToolResult) onToolResult(JSON.parse(data) as ToolResultData)
      else if (event === 'target_error' && onTargetError) onTargetError(JSON.parse(data) as TargetErrorData)
    },
    signal,
  )
}
