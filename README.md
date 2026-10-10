# mini.ai

**In plain terms:** mini.ai is a website you can run yourself where you type
in your own AI keys (from Google, Groq, OpenAI, etc. — most have a free
tier) and then chat with those models. Unlike ChatGPT or Claude's own apps,
you're not locked into one company's model, one subscription, or one way of
using it. You can ask multiple models the same question at once, build your
own "agents" with a specific personality and job, and let a few of them
argue with each other and then have a judge model pick the best answer.

I got tired of paying for five different chat subscriptions when half the
value of each one is just "talk to a model." mini.ai is my answer: one
workspace, bring your own API keys, talk to whatever model you want —
Gemini, Groq, OpenAI, Anthropic, OpenRouter, Hugging Face — and actually own
the thing instead of renting it.

It started as a simple BYOK ("bring your own key") chat UI and grew into
something a bit more interesting: you can define your own agents (a role, a
goal, guardrails, which tools they're allowed to touch), tag a handful of
them into one conversation, and watch them actually respond to each other
before a judge model synthesizes a final answer. It's not a chatbot. It's
closer to a small room full of models you get to assemble yourself.

## What can you actually do with it? (a few concrete examples)

- **"Should I take this job offer?"** — tag 3 different models (or 3 of your
  own custom agents with different personalities, e.g. an optimist and a
  skeptic) into one message. Each one answers independently, then each one
  sees what the others said and responds for real, and a judge model reads
  all of it and gives you one synthesized, reasoned verdict — instead of you
  manually comparing three separate chat tabs.
- **"What does this 40-page PDF actually say about X?"** — upload the
  document, ask your question, and the model decides on its own whether it
  needs to search the file before answering (you can watch it happen live).
  The answer comes with a clickable citation showing exactly which page it
  pulled from.
- **"What's the latest news on X?"** — the model can search the web itself,
  mid-conversation, without you having to flip a "web search" switch first.
  You watch it type its own search query, read the results, and answer —
  live, not a black box.
- **"Build me a research agent that always double-checks itself before
  answering."** — the Agent Console lets you define a saved persona (a
  role, a goal, rules it must never break, which tools it's allowed to use)
  and reuse it in any conversation like a pinned character, not a one-off
  prompt you retype every time.
- **"I don't want to pay for GPT-Plus AND Claude Pro AND Gemini Advanced
  just to compare answers."** — add your own free-tier keys for whichever
  providers you want, and pay each provider directly for only what you
  actually use. No middleman subscription markup.
- **"Every weekday at 8am, brief me on what changed in my field."** — set
  up a routine once (a prompt, a model or agent, a schedule) and it runs on
  its own, posting each result into its own inbox thread. A webhook URL lets
  any other app (GitHub, Stripe, Zapier…) start it too.
- **"Ask my research agent, then summarise it for me."** — your agents can
  hand work to each other. A general chat can pass a sub-task to the right
  specialist by name and fold the answer back in, the way a chief of staff
  delegates.
- **"Connect it to my tools, but ask me before it does anything."** — plug
  in any MCP server (Notion, GitHub, your own) and decide per tool: allow,
  ask first, or block. Asked actions pause for an Approve/Deny click in the
  chat; scheduled runs park them in an Inbox that runs each approved action
  exactly once.
- **"Remember that I prefer short answers."** — tell mini.ai something about
  yourself once, or let it quietly notice patterns across conversations, and
  it carries that into future chats — the same idea as ChatGPT/Claude's own
  memory feature, except it's yours and you can turn it off entirely.

## What it actually does (the feature list)

- **BYOK, no lock-in.** Add your own keys for Google AI Studio, Groq,
  OpenRouter, OpenAI, Anthropic, Hugging Face, and Tavily. Nothing routes
  through a middleman API — your key talks directly to the provider.
- **Multi-model, one thread.** Tag two or three raw models in the same
  message and watch them answer side by side.
- **Agents you actually build.** The Agent Console lets you define a
  persona (role, primary goal, output format, guardrail patterns, which
  tools it can use), save it, and deploy it like a first-class chat target.
- **Multi-agent collaboration.** Tag several agents into one turn and they
  run in two rounds — round one is each agent forming an independent
  opinion, round two is each agent seeing what the others said and
  responding for real. Turn on "synthesize" and a judge model reads all of
  it and gives you a single reasoned verdict instead of three answers to
  reconcile yourself.
- **Real agentic tool use.** The model itself decides, mid-answer, whether
  it needs to search the web, search your documents, or run a deeper
  multi-round research pass — the same way Claude or ChatGPT decide to use
  a tool on their own, not a checkbox you have to pre-flip. You see it
  happen live.
- **Docs / RAG.** Upload files, they get chunked and embedded locally (no
  extra API cost for that part), and any chat can ground itself in them —
  answers come with real page-level citations.
- **Deep research.** A bounded, multi-round research loop that searches,
  reads, and refines its own query up to three times before answering — you
  watch each round happen instead of staring at a spinner.
- **Persistent memory.** Like ChatGPT/Claude's memory, but yours: write
  facts about yourself directly, or let the model quietly pick up durable
  details across conversations (your role, preferences, how you like
  answers phrased). One toggle turns the whole thing off if you'd rather it
  forgot everything the moment you close the tab.
- **Every major provider.** Groq, Google AI Studio, OpenAI, Anthropic,
  OpenRouter and Hugging Face all stream and call tools through one
  interface. Keys are checked live before they're saved, and model pickers
  only list models that can actually chat.
- **Connected tools (MCP).** Add any remote MCP server, test it, and set
  each of its tools to Allow, Ask or Block. Connections are pinned to the
  address that was checked, so a server can't be used to reach your
  internal network.
- **Human approval built in.** Anything set to "Ask" pauses the answer
  until you approve it, with a 5-minute timeout. Unattended runs send it to
  your Inbox instead of guessing.
- **Routines.** Run a prompt or an agent every N minutes, daily at a set
  time on chosen weekdays (in your time zone), on demand, or from a webhook.
  Each routine keeps its own conversation as an inbox with unread dots.
- **Skills.** Save reusable instructions once and type `/name` to apply
  them, attach them to an agent, or let the model load one when it fits.
- **Agents that work together.** Agents can have their own default model,
  skills, tools and private memory, can be `@mentioned` mid-chat, and can
  delegate to each other. Describe an agent in plain words and mini.ai
  drafts it for you to review.
- **Branching and activity.** Branch any conversation from any answer to
  explore an alternative, and see every tool call and approval in one
  Activity timeline.
- **Usage, actually visible.** Every request's tokens, latency, and
  estimated cost land in a dashboard instead of a black box you find out
  about at the end of the month.

## Why it's built the way it is

A few decisions that shaped this more than anything else:

- **Your key never becomes my liability.** Provider keys are encrypted at
  rest and only ever decrypted in-process to make the one call they're
  needed for. I don't want to be a company that gets breached and leaks
  everyone's OpenAI key.
- **BYOK is the one place I bent the rule.** Everything else in this app
  tries to avoid unnecessary abstraction, but the provider layer is a real
  interface (`LLMProvider`) on purpose — Gemini, Groq, and Hugging Face all
  stream chat completions (and now tool calls) slightly differently, and
  that's exactly the kind of variation worth isolating behind one seam.
- **Backend first, then frontend, in that order, on purpose.** The API was
  built, tested, and stress-tested (300 concurrent requests, zero errors)
  before a single line of UI existed. The frontend is a client of a
  contract that was already proven to work, not the other way around.
- **Nothing ships untested against a real provider.** Mocked tests catch
  logic bugs; they don't catch a provider's SSE stream using `\r\n` instead
  of `\n`, or a 429 arriving mid-stream after other answers already sent.
  Every phase of this got a pass against real Gemini/Groq/Hugging Face
  traffic before being called done.

## Tech stack

**Backend** — Python, FastAPI (async), PostgreSQL + `pgvector` for
embeddings, SQLAlchemy 2.0 + Alembic, Redis + `arq` for background jobs
(document ingestion), Server-Sent Events for streaming, JWT auth,
`fastembed` for local embeddings, dependency management via
[`uv`](https://docs.astral.sh/uv/).

**Frontend** — React 19 + TypeScript, Vite, Tailwind CSS v4 (token-based
theming, dark mode only), React Router. No heavier framework — this is a
client app talking to a REST + SSE API, it doesn't need one.

**Infra** — Docker Compose for local Postgres/Redis, Alembic migrations,
a single script to run the whole stack.

## Getting started

```bash
# install
uv sync
cd frontend && npm install && cd ..

# configure
cp .env.example .env
# fill in DATABASE_URL, JWT_SECRET_KEY, ENCRYPTION_MASTER_KEY

# infra + migrations
docker compose up -d
uv run alembic upgrade head

# run everything (API + background worker + frontend)
./scripts/dev.sh
```

Backend at `localhost:8000/docs`, frontend at `localhost:5173`. Ctrl+C stops
all three processes `dev.sh` starts. Add your own provider keys from the
Settings page once you're in — nothing works without at least one.

## Deploying (free, everything working)

The frontend is a static site; the backend is a long-running API plus a
background worker with Postgres (pgvector) and Redis, so it can't live on
serverless functions. This free combination runs every feature:

| Piece | Service | Why |
|---|---|---|
| Frontend | Vercel (free) | Static site, redeploys on every push |
| API + worker | Render free web service | The API hosts the worker itself (`RUN_WORKER_IN_API=true`), so one free service is enough |
| Redis | Render free Key Value | Approvals, daily allowances, job queue |
| Postgres | Neon free | pgvector included; Render's own free Postgres expires after 30 days |
| Keep-awake | UptimeRobot (free) | Render free services sleep after 15 minutes idle; routines need the process awake |

1. **Neon:** create a project and copy the *direct* (non-pooled) connection
   string. The app switches it to the right driver by itself.
2. **Render:** New → Blueprint → pick this repo (it reads `render.yaml`).
   Fill in `DATABASE_URL` (the Neon string), `ENCRYPTION_MASTER_KEY`
   (generate with the command in `.env.example`), and `CORS_ORIGINS` (set it
   to your Vercel address once you have it). The first deploy runs the
   database migrations.
3. **Vercel:** import the repo, set *Root Directory* to `frontend`, and add
   `VITE_API_BASE_URL` = your Render address.
4. **UptimeRobot:** add an HTTP monitor on `https://<your-render-address>/health`
   every 5 minutes.

Pushing to `main` redeploys both sides automatically.

Free-tier limits to know about: the Render instance has 512 MB of RAM, the
free Key Value store forgets its contents on restart (a pending approval or
queued job can be lost), Neon allows 0.5 GB and sleeps after 5 idle minutes,
and one always-on Render service uses nearly all of its 750 free hours a month.
For anything beyond hobby use, move the worker to its own paid service
(`RUN_WORKER_IN_API=false`, start command `arq app.worker.WorkerSettings`).

Variables, wherever you host the backend:

| Where | Variable | Notes |
|---|---|---|
| Frontend | `VITE_API_BASE_URL` | Public URL of the backend. The only variable the frontend uses; never put a secret in a `VITE_` variable. |
| Backend | `DATABASE_URL` | Any Postgres URL with pgvector available (`postgres://…` is fine) |
| Backend | `REDIS_URL` | Approvals, allowances and background jobs |
| Backend | `JWT_SECRET_KEY` | 32+ random characters |
| Backend | `ENCRYPTION_MASTER_KEY` | Fernet key that encrypts users' stored API keys; losing it loses every stored key |
| Backend | `CORS_ORIGINS` | Your exact frontend origin, e.g. `https://app.example.com` |
| Backend | `MINIAI_SYSTEM_GROQ_API_KEY`, `MINIAI_SYSTEM_TAVILY_API_KEY` | Optional platform keys for titles and the search fallback, rationed per user per day |
| Backend | `API_DOCS_ENABLED=false` | Hides the endpoint listing |

The container (`Dockerfile`) runs `alembic upgrade head` and then the API,
with proxy headers on so rate limits see each visitor's real IP.

## Status

Backend and frontend are both feature-complete for the current scope:
multi-provider chat, agent console, multi-agent collaboration with
judge/consensus and delegation, real agentic tool use (web search / doc
search / deep research / MCP tools, model's own choice) with human approval,
routines with an approval inbox, skills, docs/RAG with citations, scoped
persistent memory, and a settings/usage dashboard. Tested end-to-end against real provider
traffic, not just mocks, and independently security-reviewed before launch.

There's plenty still worth doing — this is a project I keep iterating on,
not a finished product with a version-1.0 stamp on it. Next up: messaging
channels (chat with your agents from Telegram) and a sandboxed code tool.
