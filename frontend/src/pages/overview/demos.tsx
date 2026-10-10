import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { ModelAnswerCard } from '../../components/chat/ModelAnswerCard'
import { ToolTrace, type TraceStep } from '../../components/chat/ToolTrace'
import { Button } from '../../components/ui/Button'

/** The demos below are built from the app's own components, so what you see on
 * this page is what you get in the chat. The conversations are illustrative. */

const GROQ = 'Groq · gpt-oss-120b'
const GEMINI = 'Google AI Studio · gemini-2.5-flash'

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-lg bg-surface px-[var(--space-md)] py-[var(--space-sm)] font-body text-sm text-on-surface">
        {text}
      </div>
    </div>
  )
}

function Cards({ children }: { children: ReactNode }) {
  return <div className="grid gap-[var(--space-md)] md:grid-cols-2">{children}</div>
}

export function HeroExchange() {
  return (
    <>
      <UserBubble text="Should we rewrite our billing service in Go?" />
      <Cards>
        <ModelAnswerCard
          multi
          label={GROQ}
          text={
            '**Probably not yet.** A rewrite buys speed you may not need and costs months of feature work.\n\n' +
            '- Profile first: if the time goes to the database, Go will not change that.\n' +
            '- Rewrite one hot path, not the whole service.\n' +
            '- Revisit once CPU is the proven bottleneck.'
          }
        />
        <ModelAnswerCard
          multi
          label={GEMINI}
          text={
            '**Only if you can name the bottleneck.** Go helps with CPU-bound work and concurrency; billing is mostly I/O and correctness.\n\n' +
            '| Reason to rewrite | Holds here? |\n|---|---|\n| CPU-bound hot path | Check with a profile |\n| Team already knows Go | Worth weighing |\n| "It would be faster" | Not on its own |'
          }
        />
      </Cards>
    </>
  )
}

export function DebateDemo() {
  return (
    <>
      <UserBubble text="@Optimist @Skeptic Should I take the job offer?" />
      <Cards>
        <ModelAnswerCard
          multi
          label={GROQ}
          text="**Take it, if the growth is real.** After reading the Skeptic's points about runway, I would add one condition: get the vesting terms in writing before you resign."
        />
        <ModelAnswerCard
          multi
          label={GEMINI}
          text="**Not until the numbers are clear.** The Optimist is right that the role is a step up. My open worry is a 14-month runway, so ask about it directly."
        />
      </Cards>
      <ModelAnswerCard
        label={`Verdict · ${GROQ}`}
        text={
          '**Take it, with two conditions.** Both agents agree the role is a step up. Before deciding, ask for the vesting terms and the current runway in writing.\n\n' +
          'Drew from: the Optimist on growth and conditions, the Skeptic on runway.'
        }
      />
    </>
  )
}

export function DocsDemo() {
  const steps: TraceStep[] = [{ name: 'search_docs', arguments: { query: 'annual leave days' }, status: 'ok' }]
  return (
    <>
      <UserBubble text="How many days of annual leave do I get?" />
      <ToolTrace live steps={steps} />
      <ModelAnswerCard
        label={GROQ}
        text="You get **27 days** of paid annual leave a year, and up to 5 unused days carry over. [source: handbook.pdf, page 4]"
      />
    </>
  )
}

export function SearchDemo() {
  const steps: TraceStep[] = [
    { name: 'web_search', arguments: { query: 'latest stable Python release' }, status: 'ok' },
    { name: 'web_search', arguments: { query: 'Python 3.14 release notes' }, status: 'ok' },
  ]
  return (
    <>
      <UserBubble text="What's the newest stable Python release?" />
      <ToolTrace live steps={steps} />
      <ModelAnswerCard
        label={GROQ}
        text="**Python 3.14** is the newest stable series, and 3.14.1 is the current patch release. [source: https://www.python.org/downloads/]"
      />
    </>
  )
}

/** Same look as the real approval card, but a local toggle instead of a request. */
export function ApprovalDemo() {
  const [decision, setDecision] = useState<'approved' | 'denied' | null>(null)
  return (
    <>
      <UserBubble text="Save this week's notes as a new page in the team wiki." />
      <div className="flex flex-col gap-2 rounded-lg border border-rail-border bg-surface px-[var(--space-md)] py-[var(--space-sm)] font-body text-xs text-on-surface-mid">
        <p className="font-medium text-on-surface">Notion · create_page wants to run</p>
        <p className="font-mono text-[11px] leading-relaxed">
          title: Weekly review
          <br />
          parent: Team wiki
        </p>
        <div className="flex items-center gap-2 pt-1">
          <Button disabled={decision !== null} onClick={() => setDecision('approved')} className="!px-3 !py-1.5 !text-xs">
            Approve
          </Button>
          <Button
            variant="secondary"
            disabled={decision !== null}
            onClick={() => setDecision('denied')}
            className="!px-3 !py-1.5 !text-xs"
          >
            Deny
          </Button>
          <span role="status" className="text-on-surface">
            {decision === 'approved' ? 'Approved. The page is created once.' : decision === 'denied' ? 'Denied. The model carries on without it.' : ''}
          </span>
        </div>
      </div>
    </>
  )
}

function Meter({ label, fill, tint }: { label: string; fill: number; tint?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-body text-xs text-on-surface-mid">{label}</p>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fill}
        className="h-1.5 overflow-hidden rounded-pill bg-input"
      >
        <div className={clsx('h-full rounded-pill', tint ? 'bg-error' : 'bg-on-surface-mid')} style={{ width: `${fill}%` }} />
      </div>
    </div>
  )
}

function NoteRow({ text, badge }: { text: string; badge: string }) {
  return (
    <li className="flex items-center gap-2 rounded-lg border border-rail-border bg-surface px-[var(--space-md)] py-2.5 font-body text-sm text-on-surface">
      <span className="min-w-0 flex-1">{text}</span>
      <span className="shrink-0 rounded-pill border border-rail-border px-2 py-0.5 text-[10px] text-on-surface-mid">{badge}</span>
    </li>
  )
}

export function MemoryDemo() {
  return (
    <>
      <div className="flex flex-col gap-3 rounded-lg border border-rail-border bg-surface p-[var(--space-md)]">
        <Meter label="Memory 34% used" fill={34} />
        <Meter label="Written by you · 20% full (of your 60% share)" fill={20} />
        <Meter label="Learned automatically · 91% full (of your 40% share)" fill={91} tint />
        <p className="font-body text-xs text-error">Learned notes are almost full. Delete a few, or clear the automatic ones.</p>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        <NoteRow text="I write Go and Python, mostly backend work." badge="You" />
        <NoteRow text="Prefers short answers without a preamble." badge="Auto" />
      </ul>
    </>
  )
}

/** A saved agent, as a plain list of what defines it. */
export function AgentSheet() {
  const rows: Array<[string, ReactNode]> = [
    ['Name', 'Researcher'],
    ['Role', 'You find sources and report only what they actually say.'],
    ['Default model', GROQ],
    ['Tools', 'Web search, your documents'],
    ['Skills', '/cite'],
    ['Memory', 'Private to this agent, 2 notes'],
    ['Guardrails', 'Declines medical and legal advice'],
    [
      'Status',
      <span key="status" className="inline-flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
        Deployed
      </span>,
    ],
  ]
  return (
    <dl className="m-0 grid grid-cols-[7.5rem_1fr] gap-x-4 gap-y-2.5 font-body text-sm sm:grid-cols-[9rem_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-on-surface-mid">{term}</dt>
          <dd className="m-0 text-on-surface">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Node({ title, note, muted = false }: { title: string; note?: string; muted?: boolean }) {
  return (
    <div
      className={clsx(
        'flex flex-col gap-0.5 rounded-lg border px-3 py-2.5 font-body',
        muted ? 'border-rail-border bg-transparent' : 'border-rail-border bg-surface',
      )}
    >
      <span className="text-sm font-medium text-on-surface">{title}</span>
      {note && <span className="text-xs leading-snug text-on-surface-mid">{note}</span>}
    </div>
  )
}

function Joint() {
  return (
    <span className="flex items-center justify-center text-on-surface-low" aria-hidden="true">
      <ArrowRight className="hidden size-4 lg:block" />
      <ChevronRight className="size-4 rotate-90 lg:hidden" />
    </span>
  )
}

/** You ask once; the main model hands parts to named specialists and merges the replies. */
export function DelegationFlow() {
  return (
    <ol className="m-0 grid list-none items-center gap-2 p-0 lg:grid-cols-[1fr_auto_1.2fr_auto_1.4fr_auto_1fr]">
      <li>
        <Node title="You" note="Write me a market brief on password managers." />
      </li>
      <Joint />
      <li>
        <Node title="Main model" note="Splits the job. Offered the deployed agents by name." />
      </li>
      <Joint />
      <li className="flex flex-col gap-2">
        <Node title="Researcher" note="Finds and cites sources." />
        <Node title="Editor" note="Rewrites for a short, plain brief." />
      </li>
      <Joint />
      <li>
        <Node title="One reply" note="Both answers folded into a single message." />
      </li>
    </ol>
  )
}

/** What happens to a routine from trigger to result. */
export function RoutineFlow() {
  return (
    <ol className="m-0 grid list-none gap-2 p-0 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]">
      <li>
        <Node title="Trigger" note="A schedule, a webhook, or Run now." />
      </li>
      <Joint />
      <li>
        <Node title="Agent runs" note="With its own model, tools and skills." />
      </li>
      <Joint />
      <li>
        <Node title="Result lands" note="In the routine's own thread, with an unread dot." />
      </li>
      <Joint />
      <li>
        <Node title="You decide" note="Anything set to Ask waits in the Inbox, then runs once." muted />
      </li>
    </ol>
  )
}

type Mode = 'Allow' | 'Ask' | 'Block'
const MODES: Mode[] = ['Allow', 'Ask', 'Block']

/** The per-tool control from Settings, as a working toy. */
export function ToolAccess() {
  const [modes, setModes] = useState<Record<string, Mode>>({
    search_notes: 'Allow',
    create_page: 'Ask',
    delete_page: 'Block',
  })
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {Object.entries(modes).map(([tool, mode]) => (
        <li
          key={tool}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rail-border bg-surface px-[var(--space-md)] py-2.5"
        >
          <span className="font-mono text-xs text-on-surface">{tool}</span>
          <div role="group" aria-label={`Access for ${tool}`} className="flex overflow-hidden rounded-sm border border-rail-border">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                aria-label={`${m} ${tool}`}
                onClick={() => setModes((prev) => ({ ...prev, [tool]: m }))}
                className={clsx(
                  'px-3 py-1 font-display text-xs transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]',
                  mode === m ? 'bg-rail-elevated text-on-surface' : 'text-on-surface-mid hover:text-on-surface',
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}
