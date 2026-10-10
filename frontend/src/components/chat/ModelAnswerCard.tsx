import clsx from 'clsx'
import { AlertCircle, Check, Copy, GitBranch } from 'lucide-react'
import { useId } from 'react'
import { useSmoothText } from '../../lib/useSmoothText'
import { MarkdownText } from './MarkdownText'
import { ToolTrace, type ServerNames, type TraceStep } from './ToolTrace'
import { useCopy } from './useCopy'

export function ErrorCallout({ message, onChangeModel }: { message: string; onChangeModel?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-sm border border-rail-border bg-input px-[var(--space-sm)] py-1.5 font-body text-sm text-on-surface-mid"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-error/80" aria-hidden="true" />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="break-words">{message}</p>
        {onChangeModel && (
          <button
            type="button"
            onClick={onChangeModel}
            className="rounded-sm font-body text-xs text-on-surface underline underline-offset-2 hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
          >
            Change model
          </button>
        )}
      </div>
    </div>
  )
}

const ICON_BUTTON =
  'rounded-sm p-1 text-on-surface-low transition-opacity duration-150 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]'

interface ModelAnswerCardProps {
  /** "OpenAI · gpt-5" */
  label: string
  text: string
  /** Live card: shows the status dot and the blinking cursor. */
  streaming?: boolean
  error?: string
  toolTrace?: TraceStep[] | null
  serverNames?: ServerNames
  /** Several cards sit side by side: body gets its own scroll on wide screens. */
  multi?: boolean
  testId?: string
  onBranch?: () => void
  onChangeModel?: () => void
  /** Live card: how many characters are on screen, so the saved answer can carry on from there. */
  onReveal?: (shown: number) => void
}

/** One model's answer. Shared by the live stream and persisted history so the
 * two look identical. */
export function ModelAnswerCard({
  label,
  text,
  streaming = false,
  error,
  toolTrace,
  serverNames,
  multi = false,
  testId,
  onBranch,
  onChangeModel,
  onReveal,
}: ModelAnswerCardProps) {
  const titleId = useId()
  const { copied, copy } = useCopy(text)
  const live = streaming && !error
  const shown = useSmoothText(text, { active: streaming, onProgress: onReveal })
  const typing = shown.length < text.length

  return (
    <article
      aria-labelledby={titleId}
      data-testid={testId}
      className={clsx(
        'group flex min-w-0 flex-col gap-[var(--space-sm)] rounded-lg border border-rail-border bg-surface p-[var(--space-md)]',
        !multi && 'max-w-[72ch]',
      )}
    >
      <header className="flex min-h-7 items-center gap-2">
        <h3
          id={titleId}
          className="min-w-0 truncate rounded-pill bg-canvas px-2.5 py-0.5 font-display text-xs font-medium text-on-surface"
        >
          {label}
        </h3>
        {live && (
          <span role="status" className="inline-flex items-center">
            <span className="size-2 animate-pulse rounded-pill bg-accent" aria-hidden="true" />
            <span className="sr-only">Responding</span>
          </span>
        )}
        <span className="ml-auto flex items-center">
          {onBranch && (
            <button
              type="button"
              onClick={onBranch}
              aria-label="Branch from here"
              title="Branch from here"
              className={clsx(
                ICON_BUTTON,
                'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
              )}
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
            </button>
          )}
          {text && (
            <button
              type="button"
              onClick={() => void copy()}
              aria-label={copied ? 'Answer copied' : 'Copy answer'}
              title="Copy answer"
              className={ICON_BUTTON}
            >
              {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            </button>
          )}
        </span>
      </header>
      <div className="flex min-w-0 flex-col gap-[var(--space-sm)]">
        {toolTrace && toolTrace.length > 0 && <ToolTrace steps={toolTrace} serverNames={serverNames} />}
        {(text || live) && <MarkdownText text={shown || '…'} streaming={live || typing} />}
        {error && <ErrorCallout message={error} onChangeModel={onChangeModel} />}
      </div>
    </article>
  )
}
