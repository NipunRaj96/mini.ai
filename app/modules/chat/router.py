import asyncio
import json
import time
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.modules.agents.guardrails import check_input, check_output
from app.modules.agents.schemas import AgentResponse
from app.modules.agents.service import AgentNotFoundError, get_agent
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.chat.approvals import submit_decision
from app.modules.chat.deep_research import _ask_judge
from app.modules.chat.models import Message, MessageRole
from app.modules.chat.schemas import (
    AgentTarget,
    ApprovalDecision,
    BranchRequest,
    ConversationSummary,
    CreateConversationResponse,
    MessageResponse,
    SendMessageRequest,
    TargetSpec,
)
from app.modules.chat.service import (
    ConversationNotFoundError,
    Target,
    ToolCallEvent,
    ToolResultEvent,
    branch_conversation,
    build_target_messages,
    create_conversation,
    delete_conversation,
    get_conversation,
    list_conversations,
    list_messages,
    send_message,
)
from app.modules.chat.title_gen import apply_generated_title
from app.modules.chat.turn import (
    DEFAULT_STYLE_PROMPT,
    TurnError,
    TurnPlan,
    build_agent_context,
    build_targets,
    plan_turn,
    record_turn_usage,
)
from app.modules.keys.models import Provider, ProviderKey
from app.modules.memory.service import extract_and_save_memories, get_memory_context_block
from app.modules.providers.base import ChatMessage

VERDICT_LABEL = "Verdict"

router = APIRouter(prefix="/api/v1/chat", tags=["chat"])

_DEFAULT_STYLE_PROMPT = DEFAULT_STYLE_PROMPT


async def _zero_cost_refusal(
    db: AsyncSession, conversation_id: uuid.UUID, content: str, refusal: str
) -> EventSourceResponse:
    """No provider call, no targets, no retrieval. Persisted as a normal
    user+assistant pair so it shows in history. Shared by the single-agent path
    and multi-agent's all-tagged-agents-refused path."""
    group_id = uuid.uuid4()
    db.add(
        Message(
            conversation_id=conversation_id,
            role=MessageRole.USER,
            content=content,
            request_group_id=group_id,
        )
    )
    db.add(
        Message(
            conversation_id=conversation_id,
            role=MessageRole.ASSISTANT,
            content=refusal,
            request_group_id=group_id,
        )
    )
    await db.commit()

    async def refusal_stream():
        yield {"event": "refusal", "data": json.dumps({"text": refusal})}
        yield {"event": "done", "data": json.dumps({"conversation_id": str(conversation_id)})}

    return EventSourceResponse(refusal_stream())


async def _flag_if_violates(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    guardrail_patterns: list[str],
    provider: Provider,
    model: str,
    text: str,
) -> None:
    """Runs an agent's check_output and flags every persisted message matching
    this exact (provider, model, content) -- two targets can share all three
    (byte-identical output), and the same verdict applies to every such row."""
    if text and check_output(guardrail_patterns, text):
        matches = await db.scalars(
            select(Message).where(
                Message.conversation_id == conversation_id,
                Message.role == MessageRole.ASSISTANT,
                Message.provider == provider,
                Message.model == model,
                Message.content == text,
            )
        )
        for message in matches:
            message.flagged = True


async def _is_empty(db: AsyncSession, conversation_id: uuid.UUID) -> bool:
    return not await db.scalar(
        select(select(Message.id).where(Message.conversation_id == conversation_id).exists())
    )


def _target_error_sse(chunk) -> dict:
    return {
        "event": "target_error",
        "data": json.dumps(
            {
                "provider": chunk.provider.value,
                "model": chunk.model,
                "label": chunk.label,
                "message": chunk.error,
            }
        ),
    }


def _tool_event_sse(chunk) -> dict | None:
    if isinstance(chunk, ToolCallEvent):
        return {
            "event": "tool_call",
            "data": json.dumps(
                {
                    "provider": chunk.provider.value,
                    "model": chunk.model,
                    "call_id": chunk.call_id,
                    "name": chunk.name,
                    "arguments": chunk.arguments,
                    "approval_id": chunk.approval_id,
                }
            ),
        }
    if isinstance(chunk, ToolResultEvent):
        return {
            "event": "tool_result",
            "data": json.dumps({"call_id": chunk.call_id, "status": chunk.status}),
        }
    return None


@router.post("/approvals/{approval_id}", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("60/minute")
async def decide_approval_endpoint(
    request: Request,
    approval_id: str,
    body: ApprovalDecision,
    user: User = Depends(get_current_user),
):
    if not await submit_decision(user.id, approval_id, body.approved):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No pending approval with this id")


@router.post(
    "/conversations", response_model=CreateConversationResponse, status_code=status.HTTP_201_CREATED
)
async def create_conversation_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    conversation = await create_conversation(db, user.id)
    await db.commit()
    return conversation


@router.get("/conversations", response_model=list[ConversationSummary])
async def list_conversations_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    return await list_conversations(db, user.id)


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageResponse])
async def list_messages_endpoint(
    conversation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        conversation = await get_conversation(db, user.id, conversation_id)
        messages = await list_messages(db, user.id, conversation_id)
    except ConversationNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found") from exc
    if conversation.has_unread:
        conversation.has_unread = False
        await db.commit()
    return messages


@router.post(
    "/conversations/{conversation_id}/branch",
    response_model=CreateConversationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def branch_conversation_endpoint(
    conversation_id: uuid.UUID,
    body: BranchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        branch = await branch_conversation(db, user.id, conversation_id, body.message_id)
    except ConversationNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation or message not found") from exc
    await db.commit()
    return branch


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation_endpoint(
    conversation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await delete_conversation(db, user.id, conversation_id)
    except ConversationNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found") from exc
    await db.commit()


@router.post("/conversations/{conversation_id}/messages")
@limiter.limit("20/minute")
async def send_message_endpoint(
    request: Request,
    conversation_id: uuid.UUID,
    body: SendMessageRequest,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await get_conversation(db, user.id, conversation_id)
    except ConversationNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found") from exc

    if body.agent_id is not None and body.agent_targets:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Set either agent_id or agent_targets, not both"
        )

    # agent_targets and a bound agent_id can supply their own model; a plain
    # raw chat still needs at least one target to know what to call.
    if not body.agent_targets and not body.targets and body.agent_id is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "targets must include at least one entry")

    # synthesize (judge/consensus) only makes sense across tagged agents --
    # same fail-loud pattern as use_deep_research + use_web_search both set,
    # rather than silently no-op-ing on a path that can't run it.
    if body.synthesize and not body.agent_targets:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "synthesize is only supported when tagging 2+ agents via agent_targets",
        )

    if len(body.agent_targets) == 1 and not body.targets and not body.synthesize:
        # One tagged agent is a normal agent turn: its tools, memory and guardrails apply.
        one = body.agent_targets[0]
        body = body.model_copy(
            update={
                "agent_id": one.agent_id,
                "agent_targets": [],
                "targets": [TargetSpec(provider=one.provider, model=one.model)]
                if one.provider and one.model
                else [],
            }
        )

    if body.agent_targets:
        return await _send_multi_agent_message(conversation_id, body, background_tasks, user, db)

    agent = None
    if body.agent_id is not None:
        try:
            agent = await get_agent(db, user.id, body.agent_id)
        except AgentNotFoundError as exc:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found") from exc

        refusal = check_input(agent.guardrail_patterns, body.content)
        if refusal is not None:
            return await _zero_cost_refusal(db, conversation_id, body.content, refusal)

    specs = list(body.targets)
    if not specs:
        if agent.default_provider is None or not agent.default_model:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"{agent.name} has no default model -- pick one or set it in the Agent Console",
            )
        specs = [TargetSpec(provider=agent.default_provider, model=agent.default_model)]

    # An agent's allowed_tools is authoritative over the caller's own flags --
    # a caller can't grant an agent tools it wasn't configured with. Rejecting
    # (400) rather than silently dropping the flag, so a caller who thinks
    # they turned on grounding finds out immediately.
    if agent is not None:
        if body.use_docs and "docs" not in agent.allowed_tools:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Agent does not allow 'docs'")
        if body.use_web_search and "web_search" not in agent.allowed_tools:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Agent does not allow 'web_search'")
        if body.use_deep_research and "deep_research" not in agent.allowed_tools:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Agent invocation does not support use_deep_research"
            )
        use_docs = "docs" in agent.allowed_tools
        use_web_search = "web_search" in agent.allowed_tools
        use_deep_research = "deep_research" in agent.allowed_tools and not use_web_search
    else:
        use_docs = body.use_docs
        use_web_search = body.use_web_search
        use_deep_research = body.use_deep_research

    # Deep research IS repeated web search -- offering both is ambiguous.
    if use_deep_research and use_web_search:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "use_deep_research and use_web_search are mutually exclusive",
        )

    try:
        plan = await plan_turn(
            db,
            user,
            content=body.content,
            specs=specs,
            agent=agent,
            use_docs=use_docs,
            use_web_search=use_web_search,
            use_deep_research=use_deep_research,
            use_mcp=body.use_mcp,
            use_agents=body.use_agents,
            document_ids=body.document_ids,
            # The user switched the toggle on themselves: the model may not skip it.
            force_tool=(
                None
                if agent is not None
                else "deep_research" if body.use_deep_research else "web_search" if body.use_web_search else None
            ),
        )
    except TurnError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, exc.message) from exc
    targets = plan.targets
    if agent is not None:
        for target in targets:
            target.label = agent.name

    is_first_message = await _is_empty(db, conversation_id)

    async def event_stream():
        start = time.monotonic()
        # Keyed by target_index, not (provider, model) -- two targets can share
        # the same provider+model, and that pair alone can't disambiguate them.
        last_chunks: dict[int, object] = {}
        full_text: dict[int, str] = {}
        async for chunk in send_message(
            db,
            user.id,
            conversation_id,
            body.content,
            targets,
            system_context=plan.system_context,
            tools=plan.tools,
            tool_ctx=plan.tool_ctx,
        ):
            tool_event = _tool_event_sse(chunk)
            if tool_event is not None:
                yield tool_event
                continue
            if chunk.error:
                yield _target_error_sse(chunk)
            if chunk.delta:
                full_text[chunk.target_index] = full_text.get(chunk.target_index, "") + chunk.delta
                yield {
                    "event": "delta",
                    "data": json.dumps(
                        {"provider": chunk.provider.value, "model": chunk.model, "label": chunk.label, "text": chunk.delta}
                    ),
                }
            if chunk.finished:
                last_chunks[chunk.target_index] = chunk

        latency_ms = int((time.monotonic() - start) * 1000)
        await record_turn_usage(db, user.id, plan, last_chunks, latency_ms)

        if agent is not None:
            for i, target in enumerate(targets):
                await _flag_if_violates(
                    db,
                    conversation_id,
                    agent.guardrail_patterns,
                    target.provider,
                    target.model,
                    full_text.get(i, ""),
                )

        await db.commit()

        if is_first_message:
            background_tasks.add_task(apply_generated_title, conversation_id, body.content, user.id)

        # raw/single flow only -- multi-agent fan-out is out of scope
        # for MVP auto-extraction (an agent's own persona answering isn't really
        # "the user's own conversation" in the same sense, and it'd need its own
        # dedup-across-targets story). Add there if it proves worth the scope.
        if user.memory_enabled:
            background_tasks.add_task(
                extract_and_save_memories,
                user.id,
                body.content,
                targets[0],
                agent.id if agent is not None else None,
            )

        yield {"event": "done", "data": json.dumps({"conversation_id": str(conversation_id)})}

    return EventSourceResponse(event_stream())


async def _round1_fanout(
    history_messages: list[ChatMessage], content: str, targets: list[Target]
) -> list[str]:
    """Draft round, one per participant, called straight against each target's
    adapter -- deliberately bypasses send_message's persistence/usage-recording,
    same bypass pattern as deep_research.py's judge calls, since this text is
    discarded scaffolding for round 2, never a real turn. Concurrent via gather,
    same latency shape as the real fan-out's queue-based concurrency."""

    async def _one(target: Target) -> str:
        text = ""
        messages = build_target_messages(history_messages, content, target)
        try:
            async for chunk in target.adapter.stream_chat(messages, target.model):
                text += chunk.delta
        except Exception as exc:  # one participant's failure must not sink round 1
            # Exception type only, not str(exc) -- avoids leaking internal error
            # detail (URLs, connection errno, etc.) into another participant's prompt.
            return f"(round 1 failed: {type(exc).__name__})"
        return text

    # return_exceptions=True is defense-in-depth: _one already catches everything,
    # but this keeps a future _one that forgets to just as safe.
    return list(await asyncio.gather(*(_one(t) for t in targets), return_exceptions=True))


async def _send_multi_agent_message(
    conversation_id: uuid.UUID,
    body: SendMessageRequest,
    background_tasks: BackgroundTasks,
    user: User,
    db: AsyncSession,
) -> EventSourceResponse:
    """agent_targets path: each tagged agent states its own
    provider/model explicitly (AgentTarget) -- no positional pairing with a
    separate list, which used to risk a silent agent/model mis-pairing on
    reorder. body.targets (if any) join the same participant list unchanged,
    raw and personaless, same as the plain multi-target fan-out.

    <2 total participants after guardrail drops: single fan-out, persisted
    immediately -- identical to today's single-agent/single-target behavior.
    >=2: an unpersisted round 1 (direct adapter calls) followed by a real,
    persisted round 2 where each participant sees the others' round-1 answers.
    """
    for flag_name, enabled in (
        ("use_docs", body.use_docs),
        ("use_web_search", body.use_web_search),
        ("use_deep_research", body.use_deep_research),
    ):
        if enabled:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"{flag_name} is not supported with agent_targets"
            )

    # Fail fast, before any key lookups or provider calls: judge/consensus mode
    # is worthless without genuinely independent opinions, so gate it on the
    # user having keys for at least 3 distinct providers active right now.
    if body.synthesize:
        distinct_providers = (
            await db.scalars(
                select(ProviderKey.provider)
                .where(ProviderKey.user_id == user.id, ProviderKey.is_active.is_(True))
                .distinct()
            )
        ).all()
        if len(distinct_providers) < 3:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "judge/consensus mode needs at least 3 distinct provider keys for "
                f"meaningful diversity -- you have {len(distinct_providers)}",
            )

    # Fail fast, same pattern as every other module: load every tagged agent
    # before doing any work (guardrail checks, key lookups, provider calls).
    tagged: list[tuple[AgentTarget, AgentResponse]] = []
    for agent_target in body.agent_targets:
        try:
            agent = await get_agent(db, user.id, agent_target.agent_id)
        except AgentNotFoundError as exc:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found") from exc
        if agent_target.provider is None or not agent_target.model:
            if agent.default_provider is None or not agent.default_model:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    f"{agent.name} has no default model -- pick one or set it in the Agent Console",
                )
            agent_target = agent_target.model_copy(
                update={"provider": agent.default_provider, "model": agent.default_model}
            )
        tagged.append((agent_target, agent))

    survivors: list[tuple[AgentTarget, AgentResponse]] = []
    refusal_text: str | None = None
    for agent_target, agent in tagged:
        refusal = check_input(agent.guardrail_patterns, body.content)
        if refusal is not None:
            # Dropped, not the whole request -- zero cost: no key lookup, no
            # provider call, no Target ever built for this agent.
            refusal_text = refusal
            continue
        survivors.append((agent_target, agent))

    leftover_specs = list(body.targets)

    if not survivors and not leftover_specs:
        return await _zero_cost_refusal(db, conversation_id, body.content, refusal_text)

    # Each tagged agent is planned like a single-agent turn, so it brings its own tools,
    # skills and memory into the debate. They share one lock because their tool calls
    # all run on this request's DB session.
    shared_lock = asyncio.Lock()
    try:
        plans = [
            await plan_turn(
                db,
                user,
                content=body.content,
                specs=[agent_target],
                agent=agent,
                use_docs="docs" in agent.allowed_tools,
                use_web_search="web_search" in agent.allowed_tools,
                use_deep_research="deep_research" in agent.allowed_tools
                and "web_search" not in agent.allowed_tools,
                allow_delegation=False,
            )
            for agent_target, agent in survivors
        ]
        leftover_targets, leftover_rows = (
            await build_targets(db, user.id, leftover_specs, [DEFAULT_STYLE_PROMPT] * len(leftover_specs))
            if leftover_specs
            else ([], [])
        )
    except TurnError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, exc.message) from exc

    targets = []
    for plan, (_, agent) in zip(plans, survivors):
        target = plan.targets[0]
        target.label = agent.name
        target.system_context = plan.system_context
        target.tools, target.tool_ctx = plan.tools, plan.tool_ctx
        if plan.tool_ctx is not None:
            plan.tool_ctx.lock = shared_lock
        targets.append(target)
    targets += leftover_targets
    key_rows = [plan.key_rows[0] for plan in plans] + list(leftover_rows)
    agent_by_index: dict[int, AgentResponse] = {i: agent for i, (_, agent) in enumerate(survivors)}
    labels = [agent.name for _, agent in survivors] + [
        f"{spec.provider.value}/{spec.model}" for spec in leftover_specs
    ]

    # Agents already got their memory from plan_turn; a plain model joining the debate
    # gets it appended to its own context.
    if user.memory_enabled and leftover_targets:
        memory_block = await get_memory_context_block(db, user.id)
        if memory_block is not None:
            for target in leftover_targets:
                target.system_context = (
                    f"{target.system_context}\n\n{memory_block}" if target.system_context else memory_block
                )

    is_first_message = await _is_empty(db, conversation_id)

    async def _record_and_flag(full_text: dict[int, str], last_chunks: dict[int, object], start: float):
        latency_ms = int((time.monotonic() - start) * 1000)
        await record_turn_usage(
            db, user.id, TurnPlan(targets, key_rows, None, None, None), last_chunks, latency_ms
        )
        for i, target in enumerate(targets):
            agent = agent_by_index.get(i)
            if agent is not None:
                await _flag_if_violates(
                    db,
                    conversation_id,
                    agent.guardrail_patterns,
                    target.provider,
                    target.model,
                    full_text.get(i, ""),
                )

    if len(targets) >= 2:
        # Round 1: unpersisted draft, straight to each adapter (see
        # _round1_fanout). Round 2's system_context = each participant's own
        # persona (if any) + what everyone else answered in round 1.
        history = await list_messages(db, user.id, conversation_id)
        history_messages = [ChatMessage(role=m.role.value, content=m.content) for m in history]
        round1_texts = await _round1_fanout(history_messages, body.content, targets)

        for i, target in enumerate(targets):
            collaborators = "\n\n".join(
                f"{labels[j]}: {round1_texts[j]}" for j in range(len(targets)) if j != i
            )
            collab_block = (
                "Here is what your collaborators answered:\n\n"
                + collaborators
                + "\n\nGive your final answer, taking their input into account."
            )
            target.system_context = (
                f"{target.system_context}\n\n{collab_block}" if target.system_context else collab_block
            )

    async def event_stream():
        start = time.monotonic()
        last_chunks: dict[int, object] = {}
        full_text: dict[int, str] = {}
        async for chunk in send_message(db, user.id, conversation_id, body.content, targets):
            # This path never passes `tools=`, so a ToolCallEvent can't
            # actually occur -- guard anyway since send_message's return
            # type is now a union, so a future change here fails loudly
            # instead of an AttributeError on .delta.
            tool_event = _tool_event_sse(chunk)
            if tool_event is not None:
                yield tool_event
                continue
            if chunk.error:
                yield _target_error_sse(chunk)
            if chunk.delta:
                full_text[chunk.target_index] = full_text.get(chunk.target_index, "") + chunk.delta
                yield {
                    "event": "delta",
                    "data": json.dumps(
                        {"provider": chunk.provider.value, "model": chunk.model, "label": chunk.label, "text": chunk.delta}
                    ),
                }
            if chunk.finished:
                last_chunks[chunk.target_index] = chunk

        await _record_and_flag(full_text, last_chunks, start)

        # 2+ final answers is what makes a judge meaningful -- 1 (or 0, if
        # everything failed) is a no-op, same shape as synthesize=False.
        if body.synthesize and len(targets) >= 2:
            judge_target = targets[0]
            # Same lookup shape as _flag_if_violates: (conversation, provider,
            # model, content) identifies the just-persisted row for target 0,
            # so the judge message can share its request_group_id. created_at
            # ordering isn't reliable here -- server_default timestamps can
            # tie with an earlier turn in the same test/transaction.
            group_id = await db.scalar(
                select(Message.request_group_id).where(
                    Message.conversation_id == conversation_id,
                    Message.role == MessageRole.ASSISTANT,
                    Message.provider == judge_target.provider,
                    Message.model == judge_target.model,
                    Message.content == full_text.get(0, ""),
                )
            )
            answers_block = "\n\n".join(
                f"{labels[i]}: {full_text.get(i, '')}" for i in range(len(targets))
            )
            try:
                judge_text = await _ask_judge(
                    judge_target,
                    "Multiple AI agents were each asked the same question. Here is each "
                    "agent's final answer:\n\n"
                    + answers_block
                    + "\n\nSynthesize the best combined answer, or pick the single "
                    "strongest answer and say why, naming which agent(s) you drew from.",
                )
            except Exception as exc:
                # A flaky judge model must not sink round 2's already-streamed answers --
                # same isolation as _round1_fanout and deep_research.py's own judge call.
                # Degrades to no synthesis message, same shape as synthesize=False.
                print(f"judge/consensus call failed: {exc!r}")
                judge_text = None
            if judge_text is not None:
                db.add(
                    Message(
                        conversation_id=conversation_id,
                        role=MessageRole.ASSISTANT,
                        content=judge_text,
                        provider=judge_target.provider,
                        model=judge_target.model,
                        label=VERDICT_LABEL,
                        request_group_id=group_id,
                    )
                )
                yield {
                    "event": "delta",
                    "data": json.dumps(
                        {
                            "provider": judge_target.provider.value,
                            "model": judge_target.model,
                            "label": VERDICT_LABEL,
                            "text": judge_text,
                        }
                    ),
                }

        await db.commit()

        if is_first_message:
            background_tasks.add_task(apply_generated_title, conversation_id, body.content, user.id)

        yield {"event": "done", "data": json.dumps({"conversation_id": str(conversation_id)})}

    return EventSourceResponse(event_stream())
