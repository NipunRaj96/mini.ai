import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { ArrowUp, Bot, Globe, ScanSearch, Users, Wrench } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import type { Agent } from '../../lib/agents'
import type { Provider } from '../../lib/chat'
import { useOutage } from '../../lib/outage'
import type { Skill } from '../../lib/skills'
import { MentionMenu, type MentionItem } from './MentionMenu'
import type { ComposerTarget } from './TargetPicker'

export interface SendOptions {
  useWebSearch: boolean
  useDeepResearch: boolean
  useMcp: boolean
  useAgents: boolean
}

/** The server refuses anything longer. */
const MAX_MESSAGE_CHARS = 50_000

const MCP_PREF_KEY = 'mini_ai_use_mcp'
const AGENTS_PREF_KEY = 'mini_ai_use_agents'

// Storage can throw (private mode, blocked site data) -- default to on.
function readPref(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}

function writePref(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? 'on' : 'off')
  } catch {
    // not remembered this time; the toggle itself still works
  }
}

function pillClass(active: boolean) {
  return clsx(
    'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-2.5 py-1 font-display text-[11px] font-medium uppercase tracking-[0.03em]',
    'transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]',
    active
      ? 'border-accent bg-rail-hover text-on-surface'
      : 'border-rail-border bg-rail-elevated text-on-surface-mid hover:text-on-surface',
  )
}

/** `/` or `@` at the start of the word the caret is in. */
const MENTION_RE = /(^|\s)([/@])([^\s/@]*)$/

interface Mention {
  trigger: '/' | '@'
  start: number
  end: number
  query: string
}

function findMention(text: string, caret: number): Mention | null {
  const m = MENTION_RE.exec(text.slice(0, caret))
  if (!m) return null
  const start = m.index + m[1].length
  return { trigger: m[2] as '/' | '@', start, end: caret, query: m[3].toLowerCase() }
}

interface ComposerProps {
  activeProviders: Provider[]
  noActiveKeys: boolean
  streaming: boolean
  targets: ComposerTarget[]
  agentMode: boolean
  onToggleAgentMode: () => void
  synthesize: boolean
  onSynthesizeChange: (value: boolean) => void
  onSend: (content: string, opts: SendOptions) => void | Promise<void>
  /** Send was pressed while the service is out and no model could be loaded. */
  onSendDuringOutage?: () => void
  /** For the `/` menu. */
  skills?: Skill[]
  /** Deployed agents, for the `@` menu and the Agents toggle. */
  agents?: Agent[]
  onMentionAgent?: (agent: Agent) => void
  /** At least one active MCP server -- shows the Tools toggle. */
  mcpAvailable?: boolean
  /** Empty chat: sit in the middle of the screen instead of docked at the bottom. */
  centered?: boolean
}

/** Floating input dock: mode toggles + auto-growing textarea. Target
 * selection itself lives in the header's TargetPicker now (see Home.tsx) --
 * this component only reads `targets`/`agentMode` to gate send and to decide
 * which per-turn toggles apply. */
export function Composer({
  activeProviders,
  noActiveKeys,
  streaming,
  targets,
  agentMode,
  onToggleAgentMode,
  synthesize,
  onSynthesizeChange,
  onSend,
  onSendDuringOutage,
  skills = [],
  agents = [],
  onMentionAgent,
  mcpAvailable = false,
  centered = false,
}: ComposerProps) {
  const [input, setInput] = useState('')
  const outage = useOutage()
  const [useWebSearch, setUseWebSearch] = useState(false)
  const [useDeepResearch, setUseDeepResearch] = useState(false)
  const [useMcp, setUseMcp] = useState(() => readPref(MCP_PREF_KEY))
  const [useAgents, setUseAgents] = useState(() => readPref(AGENTS_PREF_KEY))
  const [mention, setMention] = useState<Mention | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const pendingCaret = useRef<number | null>(null)
  const [focused, setFocused] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // Synchronous lock, released in submit()'s own finally once onSend's promise
  // settles -- `streaming` is a prop that only flips after Home.tsx's async
  // handleSend runs (and, for the very first message, after an awaited
  // createConversation() call), so two Enter presses in the same tick could
  // both pass `canSend` before that prop update lands. Owning the lock locally
  // (rather than syncing off the `streaming` prop) also means a rejection
  // Home.tsx never turns into `streaming=true` still releases the lock.
  const sendingRef = useRef(false)

  // Layout effect: the box grows before paint, so a new line never flickers at the old height.
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
    if (pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current)
      pendingCaret.current = null
    }
  }, [input])

  if (noActiveKeys) {
    return (
      <div className="absolute inset-x-0 bottom-0 flex justify-center px-[var(--gutter)] pb-[var(--gutter)]">
        <div className="w-full max-w-4xl rounded-lg border border-rail-border bg-surface px-[var(--space-lg)] py-[var(--space-md)] font-body text-sm text-on-surface-mid">
          <Link to="/settings?add=key" className="rounded-sm text-on-surface underline underline-offset-2 hover:text-primary-hover">
            Add a provider key in Settings
          </Link>{' '}
          to start chatting.
        </div>
      </div>
    )
  }

  // A target sitting in the list but unchecked isn't "selected" -- only
  // enabled ones gate send, count toward agent-target detection, or unlock
  // the synthesize checkbox below.
  const enabledCount = targets.filter((t) => t.enabled).length
  const canSend = input.trim().length > 0 && enabledCount > 0 && !streaming
  // Keep Send alive then, so pressing it explains the problem instead of doing nothing.
  const blockedByOutage = outage !== null && input.trim().length > 0 && enabledCount === 0
  // Same distinct-active-provider count Home.tsx already derives from
  // listKeys() into `activeProviders` -- reused as-is instead of a second
  // fetch, it's exactly the number the backend's synthesize gate checks.
  const synthesizeEligible = activeProviders.length >= 3
  // The backend rejects use_web_search/use_deep_research outright when the
  // request carries any agent_targets (an agent's own allowed_tools is
  // authoritative instead) -- so these toggles only apply to an all-raw send.
  // Agent mode + at least one selected target means the send will carry
  // agent_targets, so force them off/hidden in that case.
  const hasAgentTargets = agentMode && enabledCount > 0
  const effectiveUseWebSearch = !hasAgentTargets && useWebSearch
  const effectiveUseDeepResearch = !hasAgentTargets && useDeepResearch
  // Agents bring their own MCP servers, so the Tools toggle only applies to raw sends.
  const showTools = mcpAvailable && !hasAgentTargets
  // Delegation is for raw chats; in Agent Mode the user is already picking agents.
  const showAgents = agents.length > 0 && !agentMode

  const source = mention?.trigger === '/' ? skills : mention?.trigger === '@' ? agents : []
  const menuItems: MentionItem[] = source
    .filter((x) => x.name.toLowerCase().includes(mention?.query ?? ''))
    .map((x) => ({ id: x.id, label: mention?.trigger === '/' ? `/${x.name}` : x.name, hint: 'description' in x ? x.description : x.role }))
  // No matches among existing items: hide the menu so Enter still sends.
  // Nothing to pick at all: show the one "create one" hint instead.
  const menuOpen = mention !== null && (menuItems.length > 0 || source.length === 0)

  function updateMention(text: string, caret: number) {
    setMention(findMention(text, caret))
    setActiveIndex(0)
  }

  function pick(item: MentionItem) {
    if (!mention) return
    const before = input.slice(0, mention.start)
    const after = input.slice(mention.end)
    if (mention.trigger === '/') {
      const insert = `/${skills.find((s) => s.id === item.id)?.name ?? ''} `
      setInput(before + insert + after.replace(/^ /, ''))
      pendingCaret.current = before.length + insert.length
    } else {
      setInput(before + after.replace(/^ /, ''))
      pendingCaret.current = before.length
      const agent = agents.find((a) => a.id === item.id)
      if (agent) onMentionAgent?.(agent)
    }
    setMention(null)
  }

  async function submit() {
    if (blockedByOutage) return onSendDuringOutage?.()
    if (!canSend || sendingRef.current) return
    sendingRef.current = true
    const text = input.trim()
    setInput('')
    setMention(null)
    try {
      await onSend(text, {
        useWebSearch: effectiveUseWebSearch,
        useDeepResearch: effectiveUseDeepResearch,
        useMcp: showTools && useMcp,
        useAgents: showAgents && useAgents,
      })
    } catch (err) {
      // Never reached the chat: give the text back instead of losing it.
      console.error('Send failed', err)
      setInput((current) => current || text)
    } finally {
      sendingRef.current = false
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMention(null)
        return
      }
      if (menuItems.length > 0) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const step = e.key === 'ArrowDown' ? 1 : -1
          setActiveIndex((i) => (i + step + menuItems.length) % menuItems.length)
          return
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault()
          pick(menuItems[Math.min(activeIndex, menuItems.length - 1)])
          return
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div
      className={clsx(
        'pointer-events-none absolute inset-x-0 flex justify-center px-[var(--gutter)]',
        centered ? 'inset-y-0 items-center' : 'bottom-0 pb-[var(--gutter)]',
      )}
    >
      <div
        className={clsx(
          'pointer-events-auto w-full rounded-lg border bg-surface p-[var(--space-md)] shadow-[var(--shadow-level3)] transition-colors duration-150',
          centered ? 'max-w-[780px]' : 'max-w-4xl',
          focused ? 'border-rail-border-strong' : 'border-rail-border',
        )}
      >
        {agentMode && enabledCount >= 2 && (
          <label className="mb-[var(--space-sm)] flex items-center gap-2 font-body text-xs text-on-surface-mid">
            <input
              type="checkbox"
              checked={synthesize}
              disabled={!synthesizeEligible}
              onChange={(e) => onSynthesizeChange(e.target.checked)}
            />
            Synthesize (judge/consensus)
            {!synthesizeEligible && (
              <span className="text-on-surface-low">— needs 3+ connected provider keys</span>
            )}
          </label>
        )}

        <div className="relative min-h-16 px-1 pt-1">
          {menuOpen && (
            <MentionMenu
              id="composer-mention-menu"
              label={mention.trigger === '/' ? 'Skills' : 'Agents'}
              items={menuItems}
              activeIndex={activeIndex}
              onPick={pick}
              onHover={setActiveIndex}
              empty={
                mention.trigger === '/'
                  ? { text: 'No skills yet — create one in Settings', to: '/settings' }
                  : { text: 'No deployed agents yet — open the Agent Console', to: '/agents' }
              }
            />
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              updateMention(e.target.value, e.target.selectionStart ?? e.target.value.length)
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false)
              setMention(null)
            }}
            onKeyDown={handleKeyDown}
            aria-autocomplete="list"
            aria-controls={menuOpen ? 'composer-mention-menu' : undefined}
            aria-activedescendant={menuOpen && menuItems.length > 0 ? `composer-mention-menu-${activeIndex}` : undefined}
            placeholder="Ask anything"
            maxLength={MAX_MESSAGE_CHARS}
            className="composer-textarea block max-h-60 w-full resize-none bg-transparent font-body text-base text-on-surface placeholder:text-on-surface-low focus:outline-none"
          />
        </div>

        <div className="mt-[var(--space-sm)] flex items-center justify-between gap-3">
        <div className="scrollbar-none flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto max-md:pr-6 max-md:[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]">
          <button
            type="button"
            aria-pressed={agentMode}
            disabled={streaming}
            onClick={onToggleAgentMode}
            className={pillClass(agentMode)}
          >
            <Bot className="h-3.5 w-3.5" aria-hidden="true" />
            Agent Mode
          </button>

          {!hasAgentTargets && (
            <>
              <button
                type="button"
                aria-pressed={useWebSearch}
                disabled={streaming}
                onClick={() => {
                  setUseWebSearch((v) => !v)
                  if (!useWebSearch) setUseDeepResearch(false)
                }}
                className={pillClass(useWebSearch)}
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                Web Search
              </button>
              <button
                type="button"
                aria-pressed={useDeepResearch}
                disabled={streaming}
                onClick={() => {
                  setUseDeepResearch((v) => !v)
                  if (!useDeepResearch) setUseWebSearch(false)
                }}
                className={pillClass(useDeepResearch)}
              >
                <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
                Deep Research
              </button>
            </>
          )}

          {showTools && (
            <button
              type="button"
              aria-pressed={useMcp}
              disabled={streaming}
              title="Let mini.ai use tools from your connected apps"
              onClick={() => {
                setUseMcp(!useMcp)
                writePref(MCP_PREF_KEY, !useMcp)
              }}
              className={pillClass(useMcp)}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Tools
            </button>
          )}
          {showAgents && (
            <button
              type="button"
              aria-pressed={useAgents}
              disabled={streaming}
              title="Let mini.ai hand parts of a request to your agents"
              onClick={() => {
                setUseAgents(!useAgents)
                writePref(AGENTS_PREF_KEY, !useAgents)
              }}
              className={pillClass(useAgents)}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Agents
            </button>
          )}
        </div>
          <Button
            aria-label="Send"
            onClick={submit}
            disabled={!canSend && !blockedByOutage}
            loading={streaming}
            className="!h-8 !w-8 shrink-0 !rounded-full !p-0"
          >
            <ArrowUp className="h-[18px] w-[18px]" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  )
}
