import { useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Link } from 'react-router-dom'
import { FROM_OVERVIEW, useBack } from '../components/PageShell'
import { Button } from '../components/ui/Button'
import { useAuth } from '../lib/auth'
import {
  AgentSheet,
  ApprovalDemo,
  DebateDemo,
  DelegationFlow,
  DocsDemo,
  HeroExchange,
  MemoryDemo,
  RoutineFlow,
  SearchDemo,
  ToolAccess,
} from './overview/demos'
import { Stage, Tabs } from './overview/Stage'

const SECTIONS = [
  { id: 'what', label: 'What it is' },
  { id: 'differs', label: 'How it differs' },
  { id: 'start', label: 'First five minutes' },
  { id: 'only', label: 'Only in mini.ai' },
  { id: 'further', label: 'Go further' },
  { id: 'limits', label: "What it doesn't do" },
  { id: 'faq', label: 'Questions' },
]

const SECTION_IDS = SECTIONS.map((s) => s.id)

const prose = 'font-body text-[15.5px] leading-[1.75] text-on-surface/70 [&_strong]:font-medium [&_strong]:text-on-surface'
const linkClasses =
  'rounded-sm underline underline-offset-4 transition-colors duration-150 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]'

function Prose({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={clsx(prose, 'm-0 max-w-[64ch]', className)}>{children}</p>
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-20 flex-col gap-[var(--space-lg)] py-[var(--space-xl)]">
      <h2
        id={`${id}-title`}
        className="m-0 font-display text-[clamp(1.5rem,2.6vw,2rem)] font-medium leading-tight tracking-[-0.02em] text-on-surface"
      >
        {title}
      </h2>
      {children}
    </section>
  )
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 border-t border-rail-border pt-[var(--space-xl)] first:border-t-0 first:pt-0">
      <h3 className="m-0 font-display text-lg font-medium tracking-[-0.01em] text-on-surface">{title}</h3>
      {children}
    </div>
  )
}

/** Highlights the section being read: the first one, in page order, that is
 * inside the reading band near the top of the viewport. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0])
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    // Callbacks only report sections that changed, so remember the rest.
    const inBand = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) inBand.add(entry.target.id)
          else inBand.delete(entry.target.id)
        }
        const first = [...ids].reverse().find((id) => inBand.has(id))
        if (first) setActive(first)
      },
      { rootMargin: '-15% 0px -70% 0px' },
    )
    ids.forEach((id) => {
      const el = document.getElementById(id)
      if (el) observer.observe(el)
    })
    return () => observer.disconnect()
  }, [ids])
  return active
}

const FIVE_MINUTES: Array<{ title: string; body: ReactNode }> = [
  {
    title: 'Add a key.',
    body: (
      <>
        In Settings, under Provider keys. Groq and Google AI Studio both have free tiers. The key is tested before it is
        saved, so a typo shows up straight away.
      </>
    ),
  },
  {
    title: 'Ask something.',
    body: 'A sensible model is picked for you. Change it from the top right, or choose several to compare their answers.',
  },
  {
    title: 'Add a file.',
    body: 'Use the + next to Docs in the sidebar (text, Markdown, PDF or Word). Ask about it and the answer points to the page it came from.',
  },
  {
    title: 'Turn on tools.',
    body: 'Web Search for current facts, Deep Research for several rounds of reading. If you have connected MCP tools, the Tools toggle offers those too.',
  },
  {
    title: 'Save a skill.',
    body: (
      <>
        In Settings, under Skills, create <code className="rounded-sm bg-input px-1 py-0.5 font-mono text-[0.85em]">brief</code>{' '}
        with the instruction "answer in at most three bullets". From then on, type{' '}
        <code className="rounded-sm bg-input px-1 py-0.5 font-mono text-[0.85em]">/brief</code> before any question.
      </>
    ),
  },
]

const COMPARISON: Array<[string, string, string]> = [
  ['Models', "One company's", 'Any of six providers, switched per message'],
  ['Cost', 'A flat subscription', 'Your provider bill, with token counts and a cost estimate for each request in Settings'],
  ['One question, several models', 'Open tabs, paste, compare by hand', 'Tag them. They answer side by side and can critique each other'],
  ['Agents', 'Usually one assistant', 'As many as you like, each with its own model, tools, skills and memory'],
  ['Actions that change something', 'Allow or block an app', 'Allow, Ask or Block each tool, with an Inbox for unattended runs'],
  ['Where it runs', 'Their servers', 'Yours, if you want. It is open source'],
]

const FAQ: Array<[string, string]> = [
  [
    'Where are my API keys stored?',
    'On the server, encrypted. A key is decrypted only for the request that needs it and is never sent back to your browser after you save it.',
  ],
  [
    'What does mini.ai cost?',
    'The software is free. You pay each provider for what you use, and Settings shows tokens, latency and estimated cost per request. Groq and Google AI Studio both have free tiers.',
  ],
  [
    'Can anyone else see my chats, agents or notes?',
    'No. Everything is tied to your account. If you run your own copy, it lives in your own database.',
  ],
  [
    'How do I stop it remembering things?',
    'Turn memory off in Settings and nothing new is saved or sent to a model. You can also delete single notes, or clear the automatic ones in one click.',
  ],
  [
    'Can I host it myself?',
    'Yes. It is a FastAPI backend, Postgres with pgvector, Redis and a React frontend. The README walks through a free-tier setup.',
  ],
]

function Panel({ children, demo, caption }: { children: ReactNode; demo: ReactNode; caption: string }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex max-w-[64ch] flex-col gap-3">{children}</div>
      <Stage caption={caption}>{demo}</Stage>
    </div>
  )
}

/** Open to everyone. Signed out, the header carries the brand and the way in;
 * signed in, it carries the way back. */
export function Overview() {
  const { isAuthenticated, isLoading } = useAuth()
  const back = useBack()
  const active = useActiveSection(SECTION_IDS)
  const signedIn = isAuthenticated
  if (isLoading) return <div className="h-dvh bg-canvas" />

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-10 border-b border-rail-border bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-[var(--gutter)] py-3">
          {signedIn ? (
            <>
              <p className="m-0 font-display text-sm font-medium text-on-surface">Overview</p>
              <Button variant="secondary" onClick={back.go}>
                {back.label}
              </Button>
            </>
          ) : (
            <>
              <Link to="/overview" className="font-display text-lg font-semibold tracking-[-0.02em] text-on-surface">
                mini.ai
              </Link>
              <div className="flex items-center gap-2">
                <Link to="/login" className={clsx(linkClasses, 'px-3 py-2 font-display text-sm font-medium text-on-surface-mid')}>
                  Log in
                </Link>
                <Link
                  to="/signup"
                  className="rounded-sm bg-primary px-4 py-2 font-display text-sm font-medium text-on-primary transition-colors duration-150 hover:bg-primary-hover"
                >
                  Sign up
                </Link>
              </div>
            </>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-x-16 px-[var(--gutter)] lg:grid-cols-[11.5rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="sticky top-20 hidden h-fit self-start py-[var(--space-xl)] lg:block">
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  aria-current={active === s.id ? 'location' : undefined}
                  className={clsx(
                    'block rounded-sm border-l-2 py-1 pl-3 font-body text-[13px] transition-colors duration-150',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]',
                    active === s.id
                      ? 'border-on-surface text-on-surface'
                      : 'border-transparent text-on-surface-mid hover:text-on-surface',
                  )}
                >
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main className="min-w-0 pb-[var(--space-xl)]">
          <div className="flex flex-col gap-[var(--space-lg)] pb-[var(--space-xl)] pt-[clamp(2rem,6vw,4.5rem)]">
            <h1 className="m-0 max-w-[20ch] font-display text-[clamp(2.25rem,5.2vw,3.5rem)] font-medium leading-[1.06] tracking-[-0.03em] text-on-surface">
              A chat workspace that runs on your own API keys.
            </h1>
            <Prose className="max-w-[60ch] text-[17px]">
              Bring keys from Groq, Google, OpenAI, Anthropic, OpenRouter or Hugging Face. Ask any of those models from one
              screen, build agents that use tools, and let them run on a schedule. You pay each provider directly, and you
              decide what an agent is allowed to do.
            </Prose>
            <a href="#start" className={clsx(linkClasses, 'w-fit font-body text-sm text-on-surface-mid')}>
              Read the walkthrough
            </a>
            <Stage caption="Same question, two models. Each answer gets its own card, so they are easy to compare." className="mt-[var(--space-lg)]">
              <HeroExchange />
            </Stage>
          </div>

          <Section id="what" title="What it is">
            <div className="flex flex-col gap-4">
              <Prose>
                If you have used ChatGPT or Gemini, the chat part will feel familiar: streaming answers, file uploads,
                memory, a history of conversations. The difference is where the models come from. Those apps are built around
                one company's models and one subscription. mini.ai has no models of its own. You add API keys, and each
                message goes from the server straight to the provider you chose, billed to your key.
              </Prose>
              <Prose>
                That changes a few things. You can switch models mid-conversation, or ask several at once. You can see how
                many tokens each request used, and an estimate of its cost where the price is known. And because the key is yours, nothing stops you from using a free tier for everyday
                questions and a stronger model only when a question needs it.
              </Prose>
              <Prose>
                The other half is agents: saved roles with their own model, tools, rules and memory. They can be called from
                a chat, from each other, or on a schedule. It is closer to a small team you manage than to one assistant.
              </Prose>
            </div>
          </Section>

          <Section id="differs" title="How it differs from a typical chat app">
            <div className="-mx-[var(--gutter)] overflow-x-auto px-[var(--gutter)] sm:mx-0 sm:px-0">
              <table className="w-full min-w-[34rem] border-collapse text-left font-body text-sm">
                <caption className="sr-only">Typical single-vendor chat app compared with mini.ai</caption>
                <thead>
                  <tr className="border-b border-rail-border text-on-surface-mid">
                    <th scope="col" className="w-[26%] py-2.5 pr-4 font-normal">
                      &nbsp;
                    </th>
                    <th scope="col" className="w-[30%] py-2.5 pr-4 font-normal">
                      A typical single-vendor app
                    </th>
                    <th scope="col" className="py-2.5 font-medium text-on-surface">
                      mini.ai
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARISON.map(([what, other, ours]) => (
                    <tr key={what} className="border-b border-rail-border align-top">
                      <th scope="row" className="py-3 pr-4 font-medium text-on-surface">
                        {what}
                      </th>
                      <td className="py-3 pr-4 text-on-surface-mid">{other}</td>
                      <td className="py-3 text-on-surface">{ours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="start" title="Your first five minutes">
            <ol className="m-0 flex max-w-[64ch] list-none flex-col gap-5 p-0">
              {FIVE_MINUTES.map((step, i) => (
                <li key={step.title} className="grid grid-cols-[1.75rem_1fr] gap-x-2">
                  <span className="font-display text-sm font-medium tabular-nums text-on-surface-low">{i + 1}.</span>
                  <p className={clsx(prose, 'm-0')}>
                    <strong>{step.title}</strong> {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </Section>

          <Section id="only" title="Things you will not find in most chat apps">
            <Prose>The conversations below are illustrative. The cards, traces and controls are the real ones from the app.</Prose>
            <Tabs
              label="Features"
              tabs={[
                {
                  id: 'debate',
                  label: 'Debate and verdict',
                  panel: (
                    <Panel
                      caption="Type @ and pick two agents, then turn on Synthesize. Two rounds, then a verdict that says whom it drew from."
                      demo={<DebateDemo />}
                    >
                      <Prose>
                        Each tagged agent answers on its own. Then each reads the others and answers again, this time with
                        their points in front of it. If you turn on Synthesize, a judge model reads the final answers and
                        writes one verdict.
                      </Prose>
                      <Prose>
                        The usual way to get this is to paste the same question into three tabs and read three monologues. The
                        verdict needs keys from three different providers, so the judge is not just the same model agreeing
                        with itself.
                      </Prose>
                    </Panel>
                  ),
                },
                {
                  id: 'files',
                  label: 'Answers from your files',
                  panel: (
                    <Panel
                      caption="Upload a file, switch nothing on, and ask. The trace shows the model searching your documents before it answers."
                      demo={<DocsDemo />}
                    >
                      <Prose>
                        Files are split up and indexed on the server, using a small embedding model that runs locally, so
                        indexing costs nothing extra. When a question needs the file, the model searches it by itself and
                        cites the page.
                      </Prose>
                      <Prose>
                        Many apps make you attach the file to each chat. Here a file stays in the sidebar, you can tick which
                        ones count, and the model only reads them when the question calls for it.
                      </Prose>
                    </Panel>
                  ),
                },
                {
                  id: 'lookup',
                  label: 'Looks things up itself',
                  panel: (
                    <Panel
                      caption="With Web Search on, the model chooses whether to search. You see each query as it happens."
                      demo={<SearchDemo />}
                    >
                      <Prose>
                        A search toggle that is always on makes every answer slower, including the ones that did not need it.
                        Here the model decides, and the steps stay visible: what it searched for, in what order, and what it
                        cited.
                      </Prose>
                      <Prose>
                        Deep Research goes further: up to three rounds of searching and reading, refining the query each time
                        before it writes the answer.
                      </Prose>
                    </Panel>
                  ),
                },
                {
                  id: 'approve',
                  label: 'Asks before it acts',
                  panel: (
                    <Panel
                      caption="Try the buttons. In the real app the reply pauses until you answer, and times out after five minutes."
                      demo={<ApprovalDemo />}
                    >
                      <Prose>
                        Reading is one thing, changing something is another. Any connected tool you set to Ask stops the
                        reply and shows what it is about to do, with its arguments. Approve and it runs once. Deny and the
                        model is told it did not run, so it cannot pretend it did.
                      </Prose>
                    </Panel>
                  ),
                },
                {
                  id: 'memory',
                  label: 'Memory with a budget',
                  panel: (
                    <Panel
                      caption="Each person gets a fixed allowance, split between notes they write and notes the app learns."
                      demo={<MemoryDemo />}
                    >
                      <Prose>
                        Memory is sent with every message, so it costs tokens every time. Instead of growing forever, it has a
                        budget: 60% for notes you write, 40% for notes it picks up on its own. When the learned share is
                        full, the oldest learned note makes room. Your own are never removed to fit a new one.
                      </Prose>
                      <Prose>
                        The learning is deliberately cautious. It reads only your message, skips questions and small talk, and
                        saves at most two short facts about you at a time.
                      </Prose>
                    </Panel>
                  ),
                },
              ]}
            />
          </Section>

          <Section id="further" title="Go further">
            <Prose>
              Most of the work in the last few releases went into agents: building them, letting them cooperate, and keeping
              them on a leash. This is the tour.
            </Prose>
            <div className="flex flex-col gap-[var(--space-xl)]">
              <Sub title="Build an agent">
                <Prose>
                  Open the Agent Console and describe what you want in a sentence, for example{' '}
                  <em>every morning, check Hacker News for AI launches and give me a five-bullet brief</em>. mini.ai drafts a
                  name, role, goal and tool list. Nothing is saved until you have read it and clicked Deploy.
                </Prose>
                <Prose>
                  An agent is more than a saved prompt. A custom GPT or a Project is a prompt plus files. Here an agent also
                  has a default model of its own, the tools it may use, rules it must not break, skills, and a private memory
                  that only it reads and writes. That is why the same agent can answer in a chat, join a debate or run on a
                  schedule without you choosing a model each time.
                </Prose>
                <Stage caption="A deployed agent called Researcher. Deployed agents appear in the @ menu, in delegation and in routines.">
                  <AgentSheet />
                </Stage>
                <Prose>
                  Skills are saved instructions you call with <code className="rounded-sm bg-input px-1 py-0.5 font-mono text-[0.85em]">/name</code>.
                  Attach them to an agent, or leave them unattached and the model can load one by itself when it fits.
                </Prose>
              </Sub>

              <Sub title="Let agents work together">
                <dl className="m-0 flex max-w-[64ch] flex-col gap-4">
                  <div className="flex flex-col gap-1">
                    <dt className="font-display text-sm font-medium text-on-surface">@mention</dt>
                    <dd className={clsx(prose, 'm-0')}>
                      Type @ in the message box and pick a deployed agent. It answers that message with its own model and
                      persona. Tag two or more and you get the debate described above.
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1">
                    <dt className="font-display text-sm font-medium text-on-surface">Delegation</dt>
                    <dd className={clsx(prose, 'm-0')}>
                      Switch on Agents next to the message box. The model can now see your deployed agents by name and role,
                      hand one a sub-task, and fold the answer back into its reply. Specialists cannot delegate again, and
                      they work without interrupting you, so a tool set to Ask is skipped on their turn.
                    </dd>
                  </div>
                </dl>
                <Stage caption="Delegation: you ask once, and the main model decides what to hand off.">
                  <DelegationFlow />
                </Stage>
                <Prose>
                  With a single assistant you would copy the research into a second chat to have it edited. Here the hand-off
                  is part of producing the answer.
                </Prose>
              </Sub>

              <Sub title="Let them work while you are away">
                <Prose>
                  A routine is a prompt, a model or agent, and a trigger: every N minutes, daily at a set time on chosen
                  weekdays in your time zone, a webhook, or Run now. Each routine keeps its own conversation, so results
                  collect in one thread and the sidebar shows an unread dot.
                </Prose>
                <Prose>
                  Webhooks are what make routines useful beyond your own schedule. Point GitHub, Stripe or Zapier at the
                  routine's address and the payload is added to the prompt as data to read, not instructions to follow. The
                  address is shown once when you create it and is stored hashed.
                </Prose>
                <Stage caption="A routine, from trigger to result.">
                  <RoutineFlow />
                </Stage>
                <Prose>
                  Unattended runs cannot ask you anything. If a routine reaches a tool set to Ask, the request waits in your
                  Inbox. Approve it there and it runs exactly once, with the result posted back to the routine's thread.
                </Prose>
              </Sub>

              <Sub title="Decide what they can touch">
                <Prose>
                  Connect any MCP server in Settings. mini.ai tests the connection and lists the server's tools, and you set
                  each one to Allow, Ask or Block. Block means the model never learns the tool exists. Ask pauses the reply
                  for an Approve or Deny. Allow just runs it.
                </Prose>
                <Stage caption="Try it. This is the same control that sits next to each tool in Settings.">
                  <ToolAccess />
                </Stage>
                <Prose>
                  Every tool call and approval is listed on the Activity page, newest first, with a link back to the
                  conversation it came from. And if an answer goes somewhere you like, branch from it: the conversation up to
                  that point is copied, and the original stays as it was.
                </Prose>
              </Sub>
            </div>
          </Section>

          <Section id="limits" title="What it does not do">
            <ul className={clsx(prose, 'm-0 flex max-w-[64ch] list-disc flex-col gap-2 pl-5')}>
              <li>
                <strong>Run code.</strong> Agents can search, read your files and call connected tools. There is no built-in
                sandbox for executing code.
              </li>
              <li>
                <strong>Drive a browser or a desktop.</strong> Some hosted agent products give each agent a computer. This does
                not.
              </li>
              <li>
                <strong>Message you elsewhere.</strong> There is no Telegram or WhatsApp channel yet. Results arrive in the app.
              </li>
              <li>
                <strong>Judge with fewer than three providers.</strong> The verdict needs keys from three different providers.
              </li>
              <li>
                <strong>Run routines without its background worker.</strong> Scheduled runs and approved actions need that
                process to be running.
              </li>
              <li>
                <strong>Make small models good at tools.</strong> Free or small models sometimes skip a tool they should have
                used, or fumble its arguments. Stronger models do better.
              </li>
            </ul>
          </Section>

          <Section id="faq" title="Questions">
            <div className="flex max-w-[64ch] flex-col">
              {FAQ.map(([question, answer]) => (
                <details key={question} className="group border-t border-rail-border last:border-b">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-3.5 font-display text-[15px] font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)] [&::-webkit-details-marker]:hidden">
                    {question}
                    <span aria-hidden="true" className="text-on-surface-low transition-transform duration-150 group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className={clsx(prose, 'm-0 pb-4')}>{answer}</p>
                </details>
              ))}
            </div>
          </Section>

          {signedIn ? (
            <section aria-labelledby="close-title" className="flex flex-col gap-4 border-t border-rail-border py-[var(--space-xl)]">
              <h2 id="close-title" className="m-0 font-display text-xl font-medium tracking-[-0.01em] text-on-surface">
                Build your first agent
              </h2>
              <Prose>Describe what you want done in plain words and the Agent Console sets it up for you to review.</Prose>
              <Link
                to="/agents"
                state={FROM_OVERVIEW}
                className="w-fit rounded-sm border border-rail-border px-4 py-2 font-display text-sm font-medium text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
              >
                Open the Agent Console
              </Link>
            </section>
          ) : (
            <section aria-labelledby="close-title" className="flex flex-col gap-4 border-t border-rail-border py-[var(--space-xl)]">
              <h2 id="close-title" className="m-0 font-display text-xl font-medium tracking-[-0.01em] text-on-surface">
                Start with one conversation
              </h2>
              <Prose>Create an account, add a key from any provider, and ask a question. The rest builds on that.</Prose>
              <Link
                to="/signup"
                className="w-fit rounded-sm bg-primary px-4 py-2 font-display text-sm font-medium text-on-primary transition-colors duration-150 hover:bg-primary-hover"
              >
                Create an account
              </Link>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}
