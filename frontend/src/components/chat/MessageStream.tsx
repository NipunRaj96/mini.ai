import clsx from 'clsx'
import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { PROVIDER_LABELS, type ChatMessage, type Provider, type ResearchStepData } from '../../lib/chat'
import { ModelAnswerCard } from './ModelAnswerCard'
import { ToolTrace, type ServerNames, type TraceStep } from './ToolTrace'

export interface StreamBlock {
  key: string
  provider: Provider
  model: string
  text: string
  /** Plain-English reason this target failed mid-turn (SSE target_error). */
  error?: string
}

const FAILED_PREFIX = '(request failed: '

/** Persisted failed replies are stored as "(request failed: <reason>)". */
function failedReason(content: string): string | null {
  if (!content.startsWith(FAILED_PREFIX)) return null
  return content.slice(FAILED_PREFIX.length).replace(/\)$/, '')
}

interface MessageStreamProps {
  messages: ChatMessage[]
  streamBlocks: StreamBlock[]
  /** Deep-research step trace for the turn currently streaming -- a sibling
   * to streamBlocks rather than per-block, since one round of research feeds
   * every target's context, not just one (see chat/router.py's event_stream).
   * Optional so existing callers/tests that predate deep research don't need
   * updating just to pass an empty array. */
  researchSteps?: ResearchStepData[]
  /** Live trace of tool calls the model made this turn -- a sibling to
   * researchSteps, same optional-for-old-callers reasoning. */
  toolCalls?: TraceStep[]
  serverNames?: ServerNames
  /** Shown as a hover action on assistant messages when provided. */
  onBranch?: (messageId: string) => void
  /** Offered next to a failed target's error. */
  onChangeModel?: () => void
  isEmpty: boolean
  onStartFirst: () => void
  /** No active provider key yet: the empty state becomes setup steps. */
  noKeys?: boolean
  /** Who will answer, e.g. "Ask anything — gpt-4o-mini will answer." */
  emptyHint?: string
}

const KEY_LINKS = [
  { label: 'Groq', href: 'https://console.groq.com/keys' },
  { label: 'Google AI Studio', href: 'https://aistudio.google.com/apikey' },
]

function ConnectModelCard() {
  return (
    <div className="w-full max-w-md rounded-lg border border-rail-border bg-surface p-[var(--space-lg)] text-left">
      <h2 className="font-display text-lg font-medium text-on-surface">Connect a model to start</h2>
      <ol className="mt-[var(--space-md)] flex list-decimal flex-col gap-2 pl-5 font-body text-sm text-on-surface-mid">
        <li>
          Get a free key from{' '}
          {KEY_LINKS.map((k, i) => (
            <span key={k.href}>
              {i > 0 && ' or '}
              <a
                href={k.href}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-sm text-on-surface underline underline-offset-2 hover:text-primary-hover"
              >
                {k.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </span>
          ))}
          .
        </li>
        <li>Paste it in Settings.</li>
        <li>Ask anything.</li>
      </ol>
      <Link
        to="/settings?add=key"
        className="mt-[var(--space-md)] inline-flex rounded-sm bg-primary px-4 py-2 font-display text-sm font-medium text-on-primary transition-colors duration-150 hover:bg-primary-hover"
      >
        Add a key
      </Link>
    </div>
  )
}

type Item = { type: 'user'; message: ChatMessage } | { type: 'assistant'; messages: ChatMessage[] }

/** Groups consecutive assistant messages that share a request_group_id — one
 * user turn with 2+ targets persists as several assistant rows, rendered
 * together as one labeled multi-block turn rather than separate messages. */
function groupMessages(messages: ChatMessage[]): Item[] {
  const items: Item[] = []
  let i = 0
  while (i < messages.length) {
    const m = messages[i]
    if (m.role === 'user') {
      items.push({ type: 'user', message: m })
      i++
      continue
    }
    const group = [m]
    let j = i + 1
    while (
      j < messages.length &&
      messages[j].role === 'assistant' &&
      m.request_group_id != null &&
      messages[j].request_group_id === m.request_group_id
    ) {
      group.push(messages[j])
      j++
    }
    items.push({ type: 'assistant', messages: group })
    i = j
  }
  return items
}

function cardLabel(provider: Provider | null, model: string | null): string {
  return `${provider ? PROVIDER_LABELS[provider] : 'assistant'}${model ? ` · ${model}` : ''}`
}

/** 1 column until `lg`; then 2 (or 3 from `xl` when 3+ models answered). */
function gridClass(count: number): string {
  return clsx(
    'grid gap-[var(--space-lg)]',
    count === 2 && 'lg:grid-cols-2',
    count > 2 && 'lg:grid-cols-2 xl:grid-cols-3',
  )
}

export function MessageStream({
  messages,
  streamBlocks,
  researchSteps = [],
  toolCalls = [],
  serverNames,
  onBranch,
  onChangeModel,
  isEmpty,
  onStartFirst,
  noKeys = false,
  emptyHint = 'Pick a model at the top right and ask anything.',
}: MessageStreamProps) {
  const items = groupMessages(messages)
  const bottomRef = useRef<HTMLDivElement>(null)
  // Live text growing in a streamBlock doesn't change `messages` or block
  // count, so the effect also needs a dependency that changes on every delta
  // -- otherwise the view stays scrolled to where it was when the block
  // first appeared, and the floating dock ends up covering new text as it
  // streams in (found live: a real answer was fully received but hidden
  // behind the composer until the user scrolled manually).
  const streamLengths = streamBlocks.map((b) => b.text.length).join(',')

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, streamLengths, researchSteps.length, toolCalls.length])

  return (
    <div className="h-full flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-4xl flex-col justify-end gap-[var(--space-lg)] px-[var(--gutter)] pb-56 pt-[var(--space-xl)]">
        {isEmpty && noKeys && (
          <div className="flex flex-1 items-center justify-center">
            <ConnectModelCard />
          </div>
        )}
        {isEmpty && !noKeys && (
          <div className="flex flex-1 flex-col items-center justify-center gap-[var(--space-sm)] text-center">
            <p className="font-display text-lg font-medium text-on-surface">What can I help with?</p>
            <p className="font-body text-sm text-on-surface-mid">{emptyHint}</p>
            <button
              type="button"
              onClick={onStartFirst}
              className="mt-[var(--space-sm)] rounded-sm border border-rail-border px-4 py-2 font-display text-sm font-medium text-on-surface-mid transition-colors duration-150 hover:bg-surface hover:text-on-surface"
            >
              New conversation
            </button>
          </div>
        )}

        {items.map((item) =>
          item.type === 'user' ? (
            <div key={item.message.id} className="flex justify-end">
              <div className="max-w-[80%] whitespace-pre-wrap break-words rounded-lg bg-surface px-[var(--space-md)] py-[var(--space-sm)] font-body text-sm text-on-surface">
                {item.message.content}
              </div>
            </div>
          ) : (
            <div key={item.messages[0].id} className={gridClass(item.messages.length)}>
              {item.messages.map((m) => (
                <ModelAnswerCard
                  key={m.id}
                  label={cardLabel(m.provider, m.model)}
                  text={failedReason(m.content) === null ? m.content : ''}
                  error={failedReason(m.content) ?? undefined}
                  toolTrace={m.tool_trace}
                  serverNames={serverNames}
                  multi={item.messages.length > 1}
                  onBranch={onBranch && (() => onBranch(m.id))}
                  onChangeModel={onChangeModel}
                />
              ))}
            </div>
          ),
        )}

        {researchSteps.length > 0 && (
          <div
            data-testid="research-trace"
            className="flex flex-col gap-1 rounded-lg border border-rail-border bg-surface px-[var(--space-md)] py-[var(--space-sm)] font-body text-xs text-on-surface-mid"
          >
            {researchSteps.map((step) => (
              <p key={step.round} className="flex items-start gap-1.5">
                <Search className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                <span>
                  Round {step.round} — searching: "{step.query}" — {step.sources_found.length} sources found
                </span>
              </p>
            ))}
          </div>
        )}

        {toolCalls.length > 0 && <ToolTrace live steps={toolCalls} serverNames={serverNames} />}

        {streamBlocks.length > 0 && (
          <div className={gridClass(streamBlocks.length)}>
            {streamBlocks.map((b) => (
              <ModelAnswerCard
                key={b.key}
                testId={`stream-block-${b.key}`}
                label={cardLabel(b.provider, b.model)}
                text={b.text}
                error={b.error}
                streaming
                multi={streamBlocks.length > 1}
                onChangeModel={onChangeModel}
              />
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  )
}
