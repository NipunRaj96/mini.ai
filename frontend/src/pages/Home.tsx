import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Menu } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { Sidebar } from '../components/chat/Sidebar'
import { MessageStream, type StreamBlock } from '../components/chat/MessageStream'
import { Composer, type SendOptions } from '../components/chat/Composer'
import { TargetPicker, type ComposerTarget } from '../components/chat/TargetPicker'
import { serverNameMap, type ServerNames, type TraceStep } from '../components/chat/ToolTrace'
import { listAgents, type Agent } from '../lib/agents'
import { useAuth } from '../lib/auth'
import { MOBILE_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { listMcpServers } from '../lib/mcpServers'
import { PROVIDER_PREFERENCE, listModels, pickDefaultModel } from '../lib/providers'
import { listSkills, type Skill } from '../lib/skills'
import {
  branchConversation,
  createConversation,
  deleteConversation,
  listConversations,
  listKeys,
  listMessages,
  sendMessage,
  targetKey,
  type AgentTarget,
  type ApiKey,
  type ChatMessage,
  type Conversation,
  type DeltaData,
  type Provider,
  type ResearchStepData,
  type Target,
} from '../lib/chat'
import { reopenOutage } from '../lib/outage'

function optimisticUserMessage(content: string): ChatMessage {
  return {
    id: `optimistic-${Date.now()}`,
    role: 'user',
    content,
    provider: null,
    model: null,
    request_group_id: null,
    created_at: new Date().toISOString(),
  }
}

const LAST_TARGETS_KEY = 'miniai.lastTargets'

function readLastTargets(): Target[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_TARGETS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((t) => t && typeof t.provider === 'string' && typeof t.model === 'string')
      : []
  } catch {
    return []
  }
}

function saveLastTargets(targets: Target[]) {
  try {
    localStorage.setItem(LAST_TARGETS_KEY, JSON.stringify(targets))
  } catch {
    // not remembered this time; the picker still works
  }
}

/** What a first-time chat runs on: the last-used models if their keys are
 * still active, else the best model of the most preferred connected provider. */
async function pickStartingTargets(chatProviders: Provider[]): Promise<Target[]> {
  const last = readLastTargets().filter((t) => chatProviders.includes(t.provider))
  if (last.length > 0) return last
  for (const provider of PROVIDER_PREFERENCE.filter((p) => chatProviders.includes(p))) {
    try {
      const model = pickDefaultModel(provider, (await listModels(provider)).map((m) => m.id))
      if (model) return [{ provider, model }]
    } catch {
      // no live model list for this key -- try the next provider
    }
  }
  return []
}

/** Same-key targets collapse into one live block — see chat.ts's targetKey
 * note. Raw and agent-tagged targets both stream deltas keyed the same way
 * (provider+model; a default-model agent's target already carries its
 * defaults), so they're flattened together here. */
function initialStreamBlocks(targets: ComposerTarget[]): StreamBlock[] {
  const blocks: StreamBlock[] = []
  const seen = new Set<string>()
  for (const t of targets) {
    const label = t.kind === 'agent' ? t.agentName : undefined
    const key = targetKey(t.provider, t.model, label)
    if (seen.has(key)) continue
    seen.add(key)
    blocks.push({ key, provider: t.provider, model: t.model, label, text: '' })
  }
  return blocks
}

/** One streamed delta applied to the live blocks. */
function applyDelta(blocks: StreamBlock[], delta: DeltaData): StreamBlock[] {
  const key = targetKey(delta.provider, delta.model, delta.label)
  return blocks.some((b) => b.key === key)
    ? blocks.map((b) => (b.key === key ? { ...b, text: b.text + delta.text } : b))
    : // e.g. the judge's verdict, which has no block of its own until it arrives
      [...blocks, { key, provider: delta.provider, model: delta.model, label: delta.label ?? undefined, text: delta.text }]
}

// Last conversation list seen this session: coming back to the chat shows it at once
// while a fresh copy loads, instead of flashing "No conversations yet".
let lastConversations: Conversation[] = []

export function Home() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  // The active conversation's identity lives in the URL (ChatGPT's /c/<id>
  // pattern), not local state -- so navigating away to /agents and back via
  // browser history restores it instead of losing it to a Home remount.
  const { conversationId } = useParams<{ conversationId?: string }>()
  const activeId = conversationId ?? null
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId

  const [keys, setKeys] = useState<ApiKey[] | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>(lastConversations)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  // The user's own message for the turn in flight, kept apart from `messages`
  // so the conversation refetch that follows a first-message navigate can't wipe it.
  const [pendingUserMessage, setPendingUserMessage] = useState<ChatMessage | null>(null)
  // Set after a turn whose conversation is still untitled; titles land a few seconds later.
  const [titleWatch, setTitleWatch] = useState<{ convId: string } | null>(null)

  const [streaming, setStreaming] = useState(false)
  const [streamingConvId, setStreamingConvId] = useState<string | null>(null)
  const [streamBlocks, setStreamBlocks] = useState<StreamBlock[]>([])
  const [researchSteps, setResearchSteps] = useState<ResearchStepData[]>([])
  const [toolCalls, setToolCalls] = useState<TraceStep[]>([])
  // Per-browser-session only -- not persisted to the backend or scoped per
  // conversation. Checking a doc here is what turns use_docs grounding on
  // (see handleSend below); there's no separate composer toggle for it anymore.
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(true)
  // On phones the sidebar is an overlay with its own open bit, closed by default.
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mobileNavRef = useRef<HTMLDivElement>(null)

  // Lifted from Composer so the header's TargetPicker and the composer's
  // Agent Mode toggle can both read/drive the same selection. Raw and agent
  // targets are mutually exclusive per turn -- toggleAgentMode below clears
  // whichever kind belongs to the mode being left.
  const [targets, setTargets] = useState<ComposerTarget[]>([])
  const [agentMode, setAgentMode] = useState(false)
  const [synthesize, setSynthesize] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [prefillAgentId, setPrefillAgentId] = useState<string | undefined>()

  const [deployedAgents, setDeployedAgents] = useState<Agent[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [serverNames, setServerNames] = useState<ServerNames>({})
  const [mcpAvailable, setMcpAvailable] = useState(false)

  useEffect(() => {
    lastConversations = conversations
  }, [conversations])

  // Deltas arrive many times a second; applying them once per frame keeps typing and
  // scrolling smooth while several models stream at once.
  // A fast model can finish before its text has typed out. The live answer then keeps
  // typing ("settling") and only swaps for the saved copy once it is fully on screen,
  // so the reply never jumps to its full length.
  const [settling, setSettling] = useState(false)
  const revealed = useRef(new Map<string, number>())
  const blocksRef = useRef<StreamBlock[]>([])
  blocksRef.current = streamBlocks
  const settlingRef = useRef(false)
  settlingRef.current = settling
  const finishSettling = useCallback(() => {
    setSettling(false)
    setStreamingConvId(null)
    setStreamBlocks([])
    setResearchSteps([])
    setToolCalls([])
  }, [])
  const allTyped = useCallback(
    () => blocksRef.current.every((b) => (revealed.current.get(b.key) ?? 0) >= b.text.length),
    [],
  )
  const onReveal = useCallback(
    (key: string, shown: number) => {
      revealed.current.set(key, shown)
      if (settlingRef.current && allTyped()) finishSettling()
    },
    [allTyped, finishSettling],
  )
  // Switching chats mid-settle: nothing left to watch, show the saved copy.
  useEffect(() => {
    if (settlingRef.current) finishSettling()
  }, [activeId, finishSettling])
  // Already typed out by the time the stream ended (or nothing to type).
  useEffect(() => {
    if (settling && allTyped()) finishSettling()
  }, [settling, allTyped, finishSettling])

  const pendingDeltas = useRef<DeltaData[]>([])
  const deltaFrame = useRef<number | null>(null)
  const flushDeltas = useCallback(() => {
    if (deltaFrame.current !== null) cancelAnimationFrame(deltaFrame.current)
    deltaFrame.current = null
    const batch = pendingDeltas.current
    pendingDeltas.current = []
    if (batch.length > 0) setStreamBlocks((prev) => batch.reduce(applyDelta, prev))
  }, [])

  useEffect(() => {
    listKeys()
      .then(setKeys)
      // Unknown, not empty: a failed load must not tell someone to add keys they already have.
      .catch(() => {})
    listConversations()
      .then(setConversations)
      .catch(() => setConversations([]))
    listAgents()
      .then((all) => setDeployedAgents(all.filter((a) => a.is_deployed)))
      .catch(() => setDeployedAgents([]))
    listSkills()
      .then(setSkills)
      .catch(() => setSkills([]))
    listMcpServers()
      .then((servers) => {
        setServerNames(serverNameMap(servers))
        setMcpAvailable(servers.some((m) => m.is_active))
      })
      .catch(() => setMcpAvailable(false))
  }, [])

  useEffect(() => {
    if (!activeId) {
      setMessages([])
      return
    }
    // Switching chats quickly must not let a slower, earlier response win.
    let stale = false
    listMessages(activeId)
      .then((msgs) => !stale && setMessages(msgs))
      .catch(() => !stale && setMessages([]))
    // Opening a conversation marks it read server-side; mirror that locally.
    setConversations((prev) => prev.map((c) => (c.id === activeId && c.has_unread ? { ...c, has_unread: false } : c)))
    return () => {
      stale = true
    }
  }, [activeId])

  useEffect(() => {
    if (!mobileNavOpen) return
    mobileNavRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileNavOpen])

  const activeProviders = useMemo(() => {
    if (!keys) return []
    const seen = new Set<Provider>()
    for (const k of keys) if (k.is_active) seen.add(k.provider)
    return [...seen]
  }, [keys])
  const noActiveKeys = keys !== null && activeProviders.length === 0
  const chatProviders = useMemo(() => activeProviders.filter((p) => p !== 'tavily'), [activeProviders])

  const needsStartingTarget = !agentMode && targets.length === 0 && chatProviders.length > 0
  useEffect(() => {
    if (!needsStartingTarget) return
    let cancelled = false
    void pickStartingTargets(chatProviders).then((picked) => {
      if (cancelled || picked.length === 0) return
      setTargets((prev) => (prev.length > 0 ? prev : picked.map((t) => ({ kind: 'raw', ...t, enabled: true }))))
    })
    return () => {
      cancelled = true
    }
  }, [needsStartingTarget, chatProviders])

  useEffect(() => {
    if (!titleWatch || titleWatch.convId !== activeId) return
    const refresh = () => {
      listConversations()
        .then(setConversations)
        .catch(() => {})
    }
    const timers = [setTimeout(refresh, 2500), setTimeout(refresh, 7000)]
    return () => timers.forEach(clearTimeout)
  }, [titleWatch, activeId])

  async function handleDeleteConversation(id: string) {
    await deleteConversation(id)
    setConversations((prev) => prev.filter((c) => c.id !== id))
    if (activeIdRef.current === id) navigate('/')
  }

  function addTarget(target: ComposerTarget) {
    setTargets((prev) => [...prev, target])
  }

  // @-mention from the composer: tag the agent, entering Agent Mode if needed
  // (which drops raw targets, same rule as toggleAgentMode).
  function handleMentionAgent(agent: Agent) {
    if (!agentMode) {
      setAgentMode(true)
      setTargets((ts) => ts.filter((t) => t.kind === 'agent'))
    }
    if (agent.default_provider && agent.default_model) {
      const target: ComposerTarget = {
        kind: 'agent',
        agentId: agent.id,
        agentName: agent.name,
        provider: agent.default_provider,
        model: agent.default_model,
        enabled: true,
        useDefault: true,
      }
      setTargets((ts) => (ts.some((t) => t.kind === 'agent' && t.agentId === agent.id && t.useDefault) ? ts : [...ts, target]))
    } else {
      setPrefillAgentId(agent.id)
      setPickerOpen(true)
    }
  }

  function handlePickerOpenChange(open: boolean) {
    setPickerOpen(open)
    if (!open) setPrefillAgentId(undefined)
  }

  async function handleBranch(messageId: string) {
    if (!activeId) return
    try {
      const conv = await branchConversation(activeId, messageId)
      setConversations(await listConversations().catch(() => [conv, ...conversations]))
      navigate(`/c/${conv.id}`)
    } catch (err) {
      console.error('Branch failed', err)
    }
  }

  // Unchecking a row only flips `enabled` -- the target stays configured
  // (provider/model intact) so re-checking it doesn't force retyping.
  function toggleTargetEnabled(index: number, enabled: boolean) {
    setTargets((prev) => prev.map((t, i) => (i === index ? { ...t, enabled } : t)))
  }

  // The only action that actually splices a target out of the list.
  function removeTarget(index: number) {
    setTargets((prev) => prev.filter((_, i) => i !== index))
  }

  // Raw and agent targets are mutually exclusive per turn, sharing the one
  // header TargetPicker whose content depends on this toggle -- switching
  // clears whatever was selected under the mode being left, so a stale
  // cross-mode selection can never silently ride along into a send.
  function toggleAgentMode() {
    setAgentMode((prev) => {
      const next = !prev
      setTargets((ts) => ts.filter((t) => t.kind === (next ? 'agent' : 'raw')))
      return next
    })
  }

  /** Service back: the keys load and Send works again. Still out: say so. */
  function retryAfterOutage() {
    listKeys().then(setKeys, reopenOutage)
  }

  async function handleSend(content: string, opts: SendOptions) {
    let convId = activeId
    if (!convId) {
      const conv = await createConversation()
      convId = conv.id
      setConversations((prev) => [conv, ...prev])
      navigate(`/c/${conv.id}`)
    }

    // A configured-but-unchecked target must never ride along into the
    // actual request -- only `enabled` rows count as "selected" for send.
    const enabledTargets = targets.filter((t) => t.enabled)
    const raw: Target[] = enabledTargets
      .filter((t): t is Extract<ComposerTarget, { kind: 'raw' }> => t.kind === 'raw')
      .map((t) => ({ provider: t.provider, model: t.model }))
    const agentTargets: AgentTarget[] = enabledTargets
      .filter((t): t is Extract<ComposerTarget, { kind: 'agent' }> => t.kind === 'agent')
      .map((t) => (t.useDefault ? { agent_id: t.agentId } : { agent_id: t.agentId, provider: t.provider, model: t.model }))
    const synthesizeEligible = activeProviders.length >= 3
    if (raw.length > 0) saveLastTargets(raw)

    revealed.current.clear()
    setSettling(false)
    setStreamBlocks(initialStreamBlocks(enabledTargets))
    setResearchSteps([])
    setToolCalls([])
    setStreamingConvId(convId)
    setStreaming(true)
    const pending = optimisticUserMessage(content)
    setPendingUserMessage(pending)
    let reconciled = false

    // The backend 400s use_docs (and web-search/deep-research) alongside
    // agent_targets -- an agent's own allowed_tools is authoritative there
    // instead, same reason Composer already forces its other two toggles off
    // once an agent is tagged.
    const useDocs = selectedDocIds.length > 0 && agentTargets.length === 0

    try {
      await sendMessage(
        convId,
        content,
        {
          targets: raw,
          agentTargets,
          synthesize: agentMode && synthesize && enabledTargets.length >= 2 && synthesizeEligible,
          useDocs,
          useWebSearch: opts.useWebSearch,
          useDeepResearch: opts.useDeepResearch,
          documentIds: useDocs ? selectedDocIds : undefined,
          useMcp: opts.useMcp,
          useAgents: opts.useAgents,
        },
        (delta) => {
          pendingDeltas.current.push(delta)
          if (deltaFrame.current === null) deltaFrame.current = requestAnimationFrame(flushDeltas)
        },
        async () => {
          flushDeltas()
          const [msgs, convs] = await Promise.all([listMessages(convId!), listConversations()])
          setMessages(msgs)
          setPendingUserMessage(null)
          reconciled = true
          setConversations(convs)
          if (convs.find((c) => c.id === convId)?.title == null) setTitleWatch({ convId: convId! })
        },
        (step) => setResearchSteps((prev) => [...prev, step]),
        (call) => setToolCalls((prev) => [...prev, call]),
        (result) =>
          setToolCalls((prev) => prev.map((c) => (c.call_id === result.call_id ? { ...c, status: result.status } : c))),
        (failure) => {
          flushDeltas()
          const key = targetKey(failure.provider, failure.model, failure.label)
          setStreamBlocks((prev) => prev.map((b) => (b.key === key ? { ...b, error: failure.message } : b)))
        },
      )
    } catch (err) {
      console.error('Send failed', err)
    } finally {
      // Drop anything still queued for the next frame: the blocks are cleared below.
      if (deltaFrame.current !== null) cancelAnimationFrame(deltaFrame.current)
      deltaFrame.current = null
      pendingDeltas.current = []
      setStreaming(false)
      setPendingUserMessage(null)
      // No server copy to reconcile with (failed or cut-off turn): keep what the user typed on screen.
      if (!reconciled && activeIdRef.current === convId) setMessages((prev) => (prev.at(-1)?.content === content ? prev : [...prev, pending]))
      // Let the live answers finish typing before they make way for the saved copies.
      if (activeIdRef.current === convId) setSettling(true)
      else finishSettling()
    }
  }

  // Only show this turn's live blocks while its own conversation is active —
  // otherwise a background stream would visually bleed into a chat the user
  // switched to.
  const liveHere = (streaming || settling) && streamingConvId === activeId
  const visibleStreamBlocks = liveHere ? streamBlocks : []
  const visibleResearchSteps = liveHere ? researchSteps : []
  const visibleToolCalls = liveHere ? toolCalls : []
  // Hidden once the server copy has arrived (a refetch can land mid-stream).
  const lastMessage = messages[messages.length - 1]
  const showPending =
    pendingUserMessage !== null &&
    streamingConvId === activeId &&
    !(lastMessage?.role === 'user' && lastMessage.content === pendingUserMessage.content)
  // While settling, this turn's saved answers wait behind their still-typing live copies.
  const lastUserIndex = messages.map((m) => m.role).lastIndexOf('user')
  const settledMessages = settling && liveHere ? messages.slice(0, lastUserIndex + 1) : messages
  const visibleMessages = showPending ? [...settledMessages, pendingUserMessage] : settledMessages

  const emptyScreen = (!activeId || noActiveKeys) && visibleMessages.length === 0 && visibleStreamBlocks.length === 0

  // Stable callbacks: the memoized Sidebar then skips the re-render on every streamed delta.
  const handleBranchRef = useRef(handleBranch)
  handleBranchRef.current = handleBranch
  const onBranch = useCallback((id: string) => void handleBranchRef.current(id), [])
  const openPicker = useCallback(() => setPickerOpen(true), [])
  const selectConversation = useCallback(
    (id: string) => {
      setMobileNavOpen(false)
      navigate(`/c/${id}`)
    },
    [navigate],
  )
  // A new conversation is just a blank screen: nothing is saved until the first
  // message is sent, so abandoned ones never pile up in the list.
  const startNewConversation = useCallback(() => {
    setMobileNavOpen(false)
    navigate('/')
  }, [navigate])
  const deleteRef = useRef(handleDeleteConversation)
  deleteRef.current = handleDeleteConversation
  const onDeleteConversation = useCallback((id: string) => void deleteRef.current(id), [])
  const onLogout = useCallback(() => void logout(), [logout])
  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), [])
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), [])

  const sidebar = (collapsed: boolean, onToggleCollapse: () => void) => (
    <Sidebar
      conversations={conversations}
      activeId={activeId}
      user={user}
      onSelect={selectConversation}
      onNew={startNewConversation}
      onDelete={onDeleteConversation}
      onLogout={onLogout}
      selectedDocIds={selectedDocIds}
      onSelectedDocsChange={setSelectedDocIds}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
    />
  )

  return (
    <div className="flex h-dvh bg-canvas">
      {isMobile ? (
        mobileNavOpen && (
          <div
            ref={mobileNavRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="fixed inset-0 z-40 flex"
          >
            {sidebar(false, closeMobileNav)}
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setMobileNavOpen(false)}
              className="flex-1 bg-black/50"
            />
          </div>
        )
      ) : (
        sidebar(!sidebarOpen, toggleSidebar)
      )}
      <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {(isMobile || !noActiveKeys) && (
          <div className="flex items-center justify-end gap-2 px-[var(--space-md)] py-[var(--space-md)]">
            {isMobile && (
              <button
                type="button"
                aria-label="Open menu"
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen(true)}
                className="mr-auto flex h-8 w-8 items-center justify-center rounded-sm text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {!noActiveKeys && (
              <TargetPicker
                activeProviders={activeProviders}
                agentMode={agentMode}
                targets={targets}
                onAdd={addTarget}
                onToggleEnabled={toggleTargetEnabled}
                onRemove={removeTarget}
                open={pickerOpen}
                onOpenChange={handlePickerOpenChange}
                prefillAgentId={prefillAgentId}
                agents={deployedAgents}
              />
            )}
          </div>
        )}
        <MessageStream
          messages={visibleMessages}
          streamBlocks={visibleStreamBlocks}
          researchSteps={visibleResearchSteps}
          toolCalls={visibleToolCalls}
          serverNames={serverNames}
          onBranch={onBranch}
          onChangeModel={openPicker}
          onReveal={onReveal}
          isEmpty={emptyScreen}
          noKeys={noActiveKeys}
        />
        <Composer
          activeProviders={activeProviders}
          noActiveKeys={noActiveKeys}
          streaming={streaming}
          targets={targets}
          agentMode={agentMode}
          onToggleAgentMode={toggleAgentMode}
          synthesize={synthesize}
          onSynthesizeChange={setSynthesize}
          onSend={handleSend}
          onSendDuringOutage={retryAfterOutage}
          skills={skills}
          agents={deployedAgents}
          onMentionAgent={handleMentionAgent}
          mcpAvailable={mcpAvailable}
          centered={emptyScreen && !noActiveKeys}
        />
      </div>
    </div>
  )
}
