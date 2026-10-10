"""Everything a chat turn needs before the first token: targets with their keys,
the system context, and the tools on offer. Shared by the streaming chat
endpoint and unattended routine runs so both behave identically."""

import json
import logging
import re
import time
import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import decrypt_secret
from app.modules.agents.guardrails import check_input
from app.modules.agents.models import OutputFormat
from app.modules.agents.service import list_deployed_agents
from app.modules.auth.models import User
from app.modules.chat.approvals import open_approval, wait_for_decision
from app.modules.actions.models import PendingAction
from app.modules.chat.service import (
    DECLINED_UNATTENDED,
    Target,
    _safe_error_message,
    build_target_messages,
    run_once,
)
from app.modules.chat.tools import (
    DEEP_RESEARCH_TOOL,
    SEARCH_DOCS_TOOL,
    WEB_SEARCH_TOOL,
    ToolContext,
)
from app.modules.docs.embedder import FastEmbedEmbedder
from app.modules.docs.models import Document
from app.modules.keys.models import Provider, ProviderKey
from app.modules.keys.service import (
    get_active_key_for_provider,
    get_active_key_row_for_provider,
    list_active_key_rows_for_provider,
)
from app.modules.mcp_servers.client import McpError, call_tool
from app.modules.mcp_servers.net import UnsafeUrlError
from app.modules.mcp_servers.models import McpServer
from app.modules.mcp_servers.service import get_tools_cached
from app.modules.memory.models import MemorySource
from app.modules.memory.service import add_memory, get_memory_context_block
from app.modules.providers.base import ToolDef
from app.modules.providers.failover import FailoverProvider
from app.modules.providers.registry import UnsupportedProviderError, build_provider
from app.modules.skills.service import (
    list_skills,
    parse_skill_invocations,
    render_skill_index,
    render_skills_block,
)
from app.modules.usage.service import record_usage

logger = logging.getLogger(__name__)

DEFAULT_STYLE_PROMPT = (
    "You are mini.ai, a direct and helpful assistant. Make every answer easy to scan:\n"
    "- Open with the direct answer in one or two sentences.\n"
    "- Then support it in short paragraphs (about three sentences at most). Use bullet "
    "lists for options, steps or pros and cons; numbered lists for sequences; ## headings "
    "only when the answer has three or more distinct parts; **bold** for key terms; a "
    "markdown table when comparing two or more things across several attributes; fenced "
    "code blocks with a language tag for all code and commands.\n"
    "- Never write a wall of text. No filler openers (\"Great question\"), no closing "
    "recap, no restating the question.\n"
    "- A casual or one-line question gets a short, plain reply -- don't add structure "
    "for its own sake."
)


class TurnError(Exception):
    """A request that can't run as asked (missing key, unsupported provider).
    Raised before anything is persisted."""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass
class TurnPlan:
    targets: list[Target]
    key_rows: list[ProviderKey]
    system_context: str | None
    tools: list[ToolDef] | None
    tool_ctx: ToolContext | None


_docs_embedder: FastEmbedEmbedder | None = None


def get_docs_embedder() -> FastEmbedEmbedder:
    # Loads an ONNX model on construction, so build it once per process.
    global _docs_embedder
    if _docs_embedder is None:
        _docs_embedder = FastEmbedEmbedder()
    return _docs_embedder


def format_source_citation(document: Document, page_number: int | None) -> str:
    if document.source_url:
        return f"[source: {document.source_url}]"
    source = f"[source: {document.filename}"
    source += f", page {page_number}]" if page_number else "]"
    return source


def build_agent_context(agent) -> str:
    """Role/goal plus an output-format block. STRICT_JSON's schema is embedded as
    text; no adapter enforces it natively."""
    parts = [f"You are acting as: {agent.role}", f"Your primary goal: {agent.primary_goal}"]
    if agent.output_format == OutputFormat.STRUCTURED_MARKDOWN:
        parts.append(
            "Format your response as structured markdown with clear headings and bullet points."
        )
    elif agent.output_format == OutputFormat.EXECUTIVE_BRIEF:
        parts.append(
            "Format your response as an executive brief: a short summary paragraph "
            "followed by key takeaways as bullet points."
        )
    elif agent.output_format == OutputFormat.STRICT_JSON:
        if agent.json_schema:
            parts.append(
                "Output ONLY valid JSON matching this schema, with no other text, no "
                f"markdown fences, no explanation:\n{json.dumps(agent.json_schema)}"
            )
        else:
            parts.append("Output ONLY valid JSON, with no other text, no markdown fences.")
    elif agent.output_format == OutputFormat.CUSTOM and agent.output_instructions:
        parts.append(agent.output_instructions)
    return "\n\n".join(parts)


async def resolve_tavily(db: AsyncSession, user_id: uuid.UUID) -> tuple[str, bool]:
    """(api_key, used_system_key). The user's own Tavily key wins; else the
    system key -- Tavily BYOK is optional, unlike chat-provider keys."""
    own_key = await get_active_key_for_provider(db, user_id, Provider.TAVILY)
    if own_key:
        return own_key, False
    return get_settings().miniai_system_tavily_api_key, True


async def record_tavily_usage(
    db: AsyncSession, user_id: uuid.UUID, used_system_key: bool, latency_ms: int
) -> None:
    key_row = None if used_system_key else await get_active_key_row_for_provider(
        db, user_id, Provider.TAVILY
    )
    # No message_id: one search can feed several targets.
    await record_usage(
        db,
        user_id,
        key_row.id if key_row else None,
        Provider.TAVILY,
        "tavily-search",
        0,
        0,
        latency_ms,
        used_system_key=used_system_key,
    )


async def build_targets(
    db: AsyncSession, user_id: uuid.UUID, specs, system_contexts: list[str | None] | None = None
) -> tuple[list[Target], list[ProviderKey]]:
    """Resolves every key before anything is persisted, so a missing key never
    leaves a user message with zero replies."""
    key_rows = []
    all_rows = []
    for spec in specs:
        rows = await list_active_key_rows_for_provider(db, user_id, spec.provider)
        if not rows:
            raise TurnError(f"No active key for provider {spec.provider.value}")
        key_rows.append(rows[0])  # usage is billed to the first key, even when a spare serves
        all_rows.append(rows)

    targets = []
    for i, (spec, rows) in enumerate(zip(specs, all_rows, strict=True)):
        try:
            adapters = [build_provider(spec.provider, decrypt_secret(r.encrypted_key)) for r in rows]
        except UnsupportedProviderError as exc:
            raise TurnError(f"{spec.provider.value} can't be used for chat") from exc
        targets.append(
            Target(
                provider=spec.provider,
                model=spec.model,
                adapter=adapters[0] if len(adapters) == 1 else FailoverProvider(adapters),
                system_context=system_contexts[i] if system_contexts else None,
            )
        )
    return targets, key_rows


_TOOL_NAME_UNSAFE = re.compile(r"[^a-zA-Z0-9_-]")


def mcp_tool_name(server_id: uuid.UUID, tool_name: str) -> str:
    # Providers only accept ^[a-zA-Z0-9_-]{1,64}$; the server prefix keeps two
    # servers' same-named tools apart.
    return f"mcp_{server_id.hex[:6]}_{_TOOL_NAME_UNSAFE.sub('_', tool_name)}"[:64]


async def call_mcp_tool(server: McpServer, tool_name: str, args: dict) -> str:
    token = decrypt_secret(server.encrypted_token) if server.encrypted_token else None
    try:
        return await call_tool(server.connection_url, token, tool_name, args)
    except (McpError, UnsafeUrlError) as exc:
        return f"tool failed: {exc.message}"
    except Exception as exc:  # network errors, timeouts: never leave a caller hanging
        return f"tool failed: {_safe_error_message(exc)}"


# Every offered tool's definition is resent on every model call, and small models
# have tight per-request limits: ~8k chars of definitions is about 2k tokens.
MCP_TOOL_BUDGET_CHARS = 8000
_DESCRIPTION_CHARS = 300
_PARAM_DESCRIPTION_CHARS = 120


def _slim(schema):
    """Same schema, with the long prose in parameter descriptions cut short."""
    if isinstance(schema, dict):
        return {
            k: (v[:_PARAM_DESCRIPTION_CHARS] if k == "description" and isinstance(v, str) else _slim(v))
            for k, v in schema.items()
        }
    if isinstance(schema, list):
        return [_slim(v) for v in schema]
    return schema


def _tool_cost(tool: ToolDef) -> int:
    return len(tool.name) + len(tool.description) + len(json.dumps(tool.parameters))


def select_mcp_tools(defs: list[ToolDef], query: str, budget: int = MCP_TOOL_BUDGET_CHARS) -> list[ToolDef]:
    """The connected tools worth offering for this message. All of them when they fit;
    otherwise the most relevant first -- tools of a server the message names, then
    tools whose name or description shares words with it -- until the budget is spent.
    The rest stay out of the request (and can't be called), so a long tool list never
    crowds out the conversation itself."""
    slim = [ToolDef(t.name, t.description[:_DESCRIPTION_CHARS], _slim(t.parameters)) for t in defs]
    if sum(_tool_cost(t) for t in slim) <= budget:
        return slim
    lowered, words = query.lower(), set(re.findall(r"[a-z0-9]{3,}", query.lower()))

    def score(tool: ToolDef) -> int:
        server = re.match(r"\[(.+?)\]", tool.description)
        named = 5 if server and server.group(1).lower() in lowered else 0
        return named + len(words & set(re.findall(r"[a-z0-9]{3,}", f"{tool.name} {tool.description}".lower())))

    chosen, used = set(), 0
    for i in sorted(range(len(slim)), key=lambda i: (-score(slim[i]), i)):
        cost = _tool_cost(slim[i])
        if used + cost <= budget:
            chosen.add(i)
            used += cost
    return [t for i, t in enumerate(slim) if i in chosen]


@dataclass
class McpToolset:
    defs: list[ToolDef]
    executors: dict
    gated: set[str]
    # exposed name -> (server, original tool name), for parking calls in the inbox
    origins: dict


async def mcp_tools(db: AsyncSession, user_id: uuid.UUID, server_ids: list[str] | None) -> McpToolset:
    """Tools from the user's active MCP servers (all of them, or only
    `server_ids`), minus denied ones. A server that can't be reached is skipped
    so one broken server never blocks the chat."""
    query = select(McpServer).where(McpServer.user_id == user_id, McpServer.is_active.is_(True))
    servers = list((await db.scalars(query)).all())
    if server_ids is not None:
        wanted = set(server_ids)
        servers = [s for s in servers if str(s.id) in wanted]

    toolset = McpToolset([], {}, set(), {})
    for server in servers:
        try:
            tools = await get_tools_cached(db, server)
        except Exception as exc:
            logger.warning("skipping MCP server %s: %s", server.id, type(exc).__name__)
            continue
        overrides = server.tool_overrides or {}
        for tool in tools:
            policy = overrides.get(tool["name"], server.tool_policy)
            name = mcp_tool_name(server.id, tool["name"])
            if policy == "deny" or name in toolset.executors:
                continue
            schema = tool.get("input_schema") or {}
            if schema.get("type") != "object":
                schema = {"type": "object", "properties": {}}
            toolset.defs.append(
                ToolDef(
                    name=name,
                    description=f"[{server.name}] {tool.get('description') or tool['name']}"[:1024],
                    parameters=schema,
                )
            )

            async def run(args, _server=server, _tool=tool["name"]):
                return await call_mcp_tool(_server, _tool, args)

            toolset.executors[name] = run
            toolset.origins[name] = (server, tool["name"])
            if policy != "auto":
                toolset.gated.add(name)
    return toolset


# Models with browsing in their training otherwise answer from memory and
# invent citation markers instead of calling the tool they were given.
TOOL_GUIDANCE = (
    "You have tools for looking things up. For anything that may have changed since "
    "your training (news, versions, prices, people, schedules) or that depends on the "
    "user's documents, call the relevant tool before answering. Cite only sources a tool "
    "actually returned; never invent citations, links or source markers."
)

REMEMBER_TOOL = ToolDef(
    name="remember",
    description=(
        "Save a short, durable note for future conversations: a user preference, a fact "
        "about their work, or a how-to you worked out. Not for one-off details."
    ),
    parameters={
        "type": "object",
        "properties": {"note": {"type": "string", "description": "One self-contained sentence"}},
        "required": ["note"],
    },
)

LOAD_SKILL_TOOL_NAME = "load_skill"
DELEGATE_TOOL_NAME = "delegate_to_agent"
MAX_DELEGATE_REPLY = 8000


def _load_skill_tool(names: list[str]) -> ToolDef:
    return ToolDef(
        name=LOAD_SKILL_TOOL_NAME,
        description="Load the full instructions of one of the user's saved skills before answering.",
        parameters={
            "type": "object",
            "properties": {"name": {"type": "string", "enum": names, "description": "Skill name"}},
            "required": ["name"],
        },
    )


def _delegate_tool(agents) -> ToolDef:
    roster = "\n".join(f"- {a.name}: {a.role[:160]}" for a in agents)
    return ToolDef(
        name=DELEGATE_TOOL_NAME,
        description=(
            "Hand a self-contained sub-task to one of the user's specialist agents and get "
            "its answer back. Use it when a request clearly falls in a specialist's area.\n"
            f"Agents:\n{roster}"
        ),
        parameters={
            "type": "object",
            "properties": {
                "agent_name": {"type": "string", "enum": [a.name for a in agents]},
                "task": {
                    "type": "string",
                    "description": "Everything the agent needs to know; it can't see this chat.",
                },
            },
            "required": ["agent_name", "task"],
        },
    )


@dataclass
class _Spec:
    provider: Provider
    model: str


def _flags_for(agent) -> dict:
    tools = agent.allowed_tools or []
    use_web_search = "web_search" in tools
    return {
        "use_docs": "docs" in tools,
        "use_web_search": use_web_search,
        "use_deep_research": "deep_research" in tools and not use_web_search,
    }


async def plan_turn(
    db: AsyncSession,
    user: User,
    *,
    content: str,
    specs,
    agent=None,
    use_docs: bool = False,
    use_web_search: bool = False,
    use_deep_research: bool = False,
    force_tool: str | None = None,
    use_mcp: bool = False,
    use_agents: bool = False,
    document_ids: list[uuid.UUID] | None = None,
    interactive: bool = True,
    allow_delegation: bool = True,
    # (routine_id, conversation_id): park approval-gated calls in the inbox.
    inbox: tuple | None = None,
) -> TurnPlan:
    targets, key_rows = await build_targets(db, user.id, specs)

    context_parts = [build_agent_context(agent)] if agent is not None else [DEFAULT_STYLE_PROMPT]
    if user.memory_enabled:
        memory_block = await get_memory_context_block(
            db, user.id, agent.id if agent is not None else None
        )
        if memory_block is not None:
            context_parts.insert(0, memory_block)

    tools: list[ToolDef] = []
    if use_docs:
        tools.append(SEARCH_DOCS_TOOL)
    if use_web_search:
        tools.append(WEB_SEARCH_TOOL)
    if use_deep_research:
        tools.append(DEEP_RESEARCH_TOOL)

    extra_executors: dict = {}
    needs_approval: set[str] = set()

    # Skills: `/name` in the message and the agent's attached skills are applied
    # up front; the rest are offered on demand so they cost one line each.
    all_skills = await list_skills(db, user.id)
    wanted = set(parse_skill_invocations(content))
    if agent is not None:
        wanted |= {str(i) for i in agent.skill_ids or []}
    applied = [sk for sk in all_skills if sk.name in wanted or str(sk.id) in wanted]
    if applied:
        context_parts.append(render_skills_block(applied))
    loadable = [sk for sk in all_skills if sk not in applied]
    if loadable:
        context_parts.append(render_skill_index(loadable))
        tools.append(_load_skill_tool([sk.name for sk in loadable]))
        by_skill_name = {sk.name: sk for sk in loadable}

        async def load_skill(args):
            skill = by_skill_name.get(str(args.get("name", "")))
            if skill is None:
                return f"tool failed: no skill named '{args.get('name')}'"
            return f"## {skill.name}\n{skill.instructions}"

        extra_executors[LOAD_SKILL_TOOL_NAME] = load_skill

    mcp_server_ids = agent.mcp_server_ids if agent is not None else None
    mcp_origins: dict = {}
    if (agent is not None and mcp_server_ids) or (agent is None and use_mcp):
        toolset = await mcp_tools(db, user.id, mcp_server_ids)
        tools += select_mcp_tools(toolset.defs, content)
        extra_executors.update(toolset.executors)
        needs_approval |= toolset.gated
        mcp_origins = toolset.origins

    # Agents that already use tools keep their own notes; plain chats and
    # tool-less personas rely on automatic extraction (and stay tool-free, which
    # matters for models without tool support).
    if user.memory_enabled and agent is not None and tools and interactive:
        tools.append(REMEMBER_TOOL)
        scope = agent.id

        async def remember(args):
            note = str(args.get("note") or "").strip()[:500]
            if not note:
                return "tool failed: note is empty"
            saved = await add_memory(db, user.id, note, source=MemorySource.AUTO, agent_id=scope)
            return "Saved." if saved is not None else "Already known."

        extra_executors[REMEMBER_TOOL.name] = remember

    delegation_on = allow_delegation and (
        (agent is None and use_agents) or (agent is not None and "delegate" in (agent.allowed_tools or []))
    )
    if delegation_on:
        team = [a for a in await list_deployed_agents(db, user.id) if agent is None or a.id != agent.id]
        if team:
            tools.append(_delegate_tool(team))
            extra_executors[DELEGATE_TOOL_NAME] = _make_delegate(
                db, user, team, _Spec(targets[0].provider, targets[0].model), document_ids, interactive
            )

    if use_web_search or use_deep_research or use_docs:
        context_parts.append(TOOL_GUIDANCE)
    system_context = "\n\n".join(context_parts)
    if not tools:
        return TurnPlan(targets, key_rows, system_context, None, None)

    tavily_key = None
    record_tavily = None
    used_system = False
    if use_web_search or use_deep_research:
        tavily_key, used_system = await resolve_tavily(db, user.id)

        async def record_tavily(latency_ms: int) -> None:
            await record_tavily_usage(db, user.id, used_system, latency_ms)

    tool_ctx = ToolContext(
        db=db,
        user_id=user.id,
        embedder=get_docs_embedder(),
        format_citation=format_source_citation,
        tavily_key=tavily_key,
        system_tavily=used_system,
        record_tavily_usage=record_tavily,
        # An empty selection means unscoped; hybrid_search treats [] as "no docs".
        document_ids=document_ids or None,
        judge_target=targets[0] if targets else None,
        extra_executors=extra_executors,
        force_first_tool=force_tool if force_tool in {t.name for t in tools} else None,
        needs_approval=needs_approval,
        offered={t.name for t in tools},
        open_approval=(lambda approval_id: open_approval(user.id, approval_id)) if interactive else None,
        await_approval=(lambda approval_id: wait_for_decision(user.id, approval_id)) if interactive else None,
        defer_approval=_make_inbox_defer(db, user.id, mcp_origins, inbox) if inbox else None,
    )
    return TurnPlan(targets, key_rows, system_context, tools, tool_ctx)


MAX_PENDING_ACTIONS = 50


def _make_inbox_defer(db, user_id, origins, inbox):
    routine_id, conversation_id = inbox

    async def defer(name: str, args: dict) -> str:
        origin = origins.get(name)
        if origin is None:
            return DECLINED_UNATTENDED
        waiting = await db.scalar(
            select(func.count(PendingAction.id)).where(
                PendingAction.user_id == user_id, PendingAction.status == "pending"
            )
        )
        if waiting >= MAX_PENDING_ACTIONS:
            return (
                "This action needs the user's approval, but their inbox is full. "
                "It did not run. Tell the user to review their inbox."
            )
        server, tool_name = origin
        action = PendingAction(
            user_id=user_id,
            routine_id=routine_id,
            conversation_id=conversation_id,
            server_id=server.id,
            tool_name=tool_name,
            arguments=args or {},
        )
        db.add(action)
        await db.flush()
        return (
            f"Queued for the user's approval in their inbox. It has NOT run yet. "
            f"Tell the user that '{server.name} · {tool_name}' is waiting for their approval "
            "and that the result will be posted here once they approve it."
        )

    return defer


def _make_delegate(db, user, team, caller_spec, document_ids, interactive):
    # Sub-agents run unattended (interactive=False): their tool events never reach
    # the client, so an approval prompt from them could never be answered.
    by_name = {a.name.lower(): a for a in team}

    async def delegate(args):
        name = str(args.get("agent_name") or "").strip()
        task = str(args.get("task") or "").strip()
        if not name or not task:
            return "tool failed: agent_name and task are both required"
        sub = by_name.get(name.lower())
        if sub is None:
            return f"tool failed: no agent named '{name}'. Available: {', '.join(a.name for a in team)}"
        refusal = check_input(sub.guardrail_patterns or [], task)
        if refusal is not None:
            return f"{sub.name} declined: {refusal}"

        plan = None
        if sub.default_provider and sub.default_model:
            try:
                plan = await plan_turn(
                    db, user, content=task, specs=[_Spec(sub.default_provider, sub.default_model)],
                    agent=sub, document_ids=document_ids, interactive=False,
                    allow_delegation=False, **_flags_for(sub),
                )
            except TurnError:
                plan = None  # no key for its own model: borrow the caller's
        if plan is None:
            try:
                plan = await plan_turn(
                    db, user, content=task, specs=[caller_spec], agent=sub,
                    document_ids=document_ids, interactive=False,
                    allow_delegation=False, **_flags_for(sub),
                )
            except TurnError as exc:
                return f"tool failed: {exc.message}"

        target = plan.targets[0]
        start = time.monotonic()
        text, last = await run_once(
            target,
            build_target_messages([], task, target, plan.system_context),
            plan.tools,
            plan.tool_ctx,
        )
        await record_turn_usage(
            db, user.id, plan, {0: last} if last else {}, int((time.monotonic() - start) * 1000)
        )
        if len(text) > MAX_DELEGATE_REPLY:
            text = text[:MAX_DELEGATE_REPLY] + "… (truncated)"
        return f"{sub.name} replied:\n{text}"

    return delegate


async def record_turn_usage(
    db: AsyncSession, user_id: uuid.UUID, plan: TurnPlan, last_chunks: dict, latency_ms: int
) -> None:
    for i, (target, key_row) in enumerate(zip(plan.targets, plan.key_rows, strict=True)):
        final_chunk = last_chunks.get(i)
        await record_usage(
            db,
            user_id,
            key_row.id,
            target.provider,
            target.model,
            (final_chunk.input_tokens or 0) if final_chunk else 0,
            (final_chunk.output_tokens or 0) if final_chunk else 0,
            latency_ms,
            message_id=target.message_id,
        )
