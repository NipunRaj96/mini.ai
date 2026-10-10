import asyncio
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import TYPE_CHECKING

import httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.chat.models import Conversation, Message, MessageRole
from app.modules.keys.models import Provider
from app.modules.providers.base import ChatMessage, LLMProvider, ToolCall, ToolDef

if TYPE_CHECKING:
    # Only for typing -- tools.py imports THIS module at load time (for
    # _safe_error_message), so service.py must not import tools.py back at
    # module level or the two would cycle. The tool loop imports it lazily,
    # inside _stream_target, once both modules are already fully loaded.
    from app.modules.chat.tools import ToolContext


class ConversationNotFoundError(Exception):
    pass


async def create_conversation(db: AsyncSession, user_id: uuid.UUID) -> Conversation:
    conversation = Conversation(user_id=user_id)
    db.add(conversation)
    await db.flush()
    return conversation


async def list_conversations(db: AsyncSession, user_id: uuid.UUID) -> list[Conversation]:
    # A conversation nobody has written in yet isn't worth listing.
    has_messages = select(Message.id).where(Message.conversation_id == Conversation.id).exists()
    result = await db.scalars(
        select(Conversation)
        .where(Conversation.user_id == user_id, has_messages)
        .order_by(Conversation.updated_at.desc())
    )
    return list(result.all())


async def get_conversation(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID
) -> Conversation:
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.user_id != user_id:
        raise ConversationNotFoundError(conversation_id)
    return conversation


async def list_messages(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID
) -> list[Message]:
    await get_conversation(db, user_id, conversation_id)
    result = await db.scalars(
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at)
    )
    return list(result.all())


async def branch_conversation(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID, message_id: uuid.UUID
) -> Conversation:
    """New conversation holding everything up to and including the turn that
    `message_id` belongs to. Raises ConversationNotFoundError for an unknown
    message too, so a foreign id leaks nothing."""
    source = await get_conversation(db, user_id, conversation_id)
    messages = await list_messages(db, user_id, conversation_id)
    index = next((i for i, m in enumerate(messages) if m.id == message_id), None)
    if index is None:
        raise ConversationNotFoundError(message_id)
    group = messages[index].request_group_id
    keep = [
        m for i, m in enumerate(messages)
        if i <= index or (group is not None and m.request_group_id == group)
    ]

    branch = Conversation(user_id=user_id, title=f"{source.title or 'Conversation'} (branch)")
    db.add(branch)
    await db.flush()
    for m in keep:
        db.add(
            Message(
                conversation_id=branch.id,
                role=m.role,
                content=m.content,
                provider=m.provider,
                model=m.model,
                request_group_id=m.request_group_id,
                flagged=m.flagged,
                tool_trace=m.tool_trace,
                # Keeps the original order, ties included.
                created_at=m.created_at,
            )
        )
    await db.flush()
    return branch


async def delete_conversation(
    db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID
) -> None:
    conversation = await get_conversation(db, user_id, conversation_id)
    await db.delete(conversation)


@dataclass
class Target:
    provider: Provider
    model: str
    adapter: LLMProvider
    system_context: str | None = None
    # Shown on the answer card instead of the model name: an agent's name.
    label: str | None = None
    # This target's own tools (an agent's), used instead of the turn-wide ones.
    tools: list[ToolDef] | None = None
    tool_ctx: "ToolContext | None" = None
    # Set by send_message once its assistant Message is persisted -- lets a
    # caller (router.py's record_usage calls) link the usage event to the
    # exact message it billed for, without a second re-query.
    message_id: uuid.UUID | None = None


@dataclass
class TargetChunk:
    provider: Provider
    model: str
    delta: str
    finished: bool = False
    input_tokens: int | None = None
    output_tokens: int | None = None
    error: str | None = None
    label: str | None = None
    # Stable public disambiguator for external consumers (e.g. the router's
    # usage tracking): provider+model alone collide when two targets share
    # the same model, so callers must key off this, not (provider, model).
    target_index: int = -1


@dataclass
class ToolCallEvent:
    """Yielded mid-stream, live, the moment a target's model requests a tool
    call -- same established shape as deep_research.py's DeepResearchStep
    (a dataclass yielded alongside the "real" chunk type, isinstance-checked
    by the caller). router.py turns this into its own `tool_call` SSE event."""

    provider: Provider
    model: str
    name: str
    arguments: dict
    target_index: int = -1
    # Ours, not the provider's: provider ids can be empty or repeat across rounds.
    call_id: str = ""
    # Set when the call is paused until the user approves or denies it.
    approval_id: str | None = None


@dataclass
class ToolResultEvent:
    provider: Provider
    model: str
    call_id: str
    status: str  # "ok" | "failed" | "denied" | "queued"
    target_index: int = -1


DECLINED_BY_USER = (
    "The user declined this action, so it did not run and you have no result from it. "
    "Don't retry it and don't guess what it would have returned. Answer only from what "
    "you already know for sure, and say plainly that you couldn't check without it."
)
TOO_MANY_APPROVALS = (
    "This action needs the user's approval, but several requests are already waiting "
    "for them. It did not run; ask the user to answer those first."
)
DECLINED_UNATTENDED = (
    "This action needs the user's approval, which isn't possible in an unattended run. "
    "Continue without it and mention that it was skipped."
)


async def _run_tool_call(call, tool_ctx, emit) -> tuple[str, str, str]:
    """(result fed back to the model, status, call_id). Emits the live tool_call
    event first, pausing for approval when the tool requires it."""
    call_id = uuid.uuid4().hex[:12]
    offered = getattr(tool_ctx, "offered", None)
    if offered is not None and call.name not in offered:
        await emit(call_id, None)
        return f"tool failed: unknown tool '{call.name}'", "failed", call_id
    gated = call.name in getattr(tool_ctx, "needs_approval", ())
    open_approval = getattr(tool_ctx, "open_approval", None)
    await_approval = getattr(tool_ctx, "await_approval", None)
    approval_id = uuid.uuid4().hex if gated and await_approval else None

    if approval_id and open_approval and await open_approval(approval_id) is False:
        await emit(call_id, None)
        return TOO_MANY_APPROVALS, "denied", call_id
    await emit(call_id, approval_id)

    if tool_ctx is None:
        return "tool failed: no tool context available", "failed", call_id
    if gated and not await_approval:
        defer = getattr(tool_ctx, "defer_approval", None)
        if defer is not None:
            return await defer(call.name, call.arguments), "queued", call_id
        return DECLINED_UNATTENDED, "denied", call_id
    if approval_id and not await await_approval(approval_id):
        return DECLINED_BY_USER, "denied", call_id

    from app.modules.chat.tools import execute_tool  # lazy: see import note above

    result = await execute_tool(call.name, call.arguments, tool_ctx)
    return result, ("failed" if result.startswith("tool failed") else "ok"), call_id


def build_target_messages(
    history_messages: list[ChatMessage],
    content: str,
    target: Target,
    system_context: str | None = None,
) -> list[ChatMessage]:
    """Provider-payload messages for one target: its own system_context (falling
    back to the shared one) + conversation history + the new user turn. Shared by
    send_message's fan-out and multi-agent round 1 (chat/router.py), which calls
    target adapters directly, bypassing persistence.
    """
    effective_system_context = target.system_context or system_context
    messages = []
    if effective_system_context:
        messages.append(ChatMessage(role="system", content=effective_system_context))
    messages.extend(history_messages)
    messages.append(ChatMessage(role="user", content=content))
    return messages


_DONE = object()
FAILED_REPLY_PREFIX = "(request failed: "
EMPTY_REPLY = "the model returned an empty reply -- try again or pick another model"


_STATUS_HINTS = {
    400: "the provider rejected the request (the model may not support this kind of chat)",
    401: "the provider rejected your API key",
    402: "the provider says your account is out of credits",
    403: "your API key isn't allowed to use this model",
    404: "this model wasn't found -- it may have been retired, pick another one",
    413: "the conversation is too long for this model",
    429: "you've hit this provider's rate limit -- wait a moment or switch models",
    500: "the provider had an internal error",
    502: "the provider is temporarily unavailable",
    503: "the provider is temporarily unavailable",
}


def _safe_error_message(exc: Exception) -> str:
    """Never surface str(exc) here -- httpx bakes the full request URL into
    its exception text, and at least one adapter (Google AI Studio) used to
    send its API key as a query param, so a raw exception message could leak
    a secret into the SSE stream and into this turn's persisted Message row
    (which then gets replayed as history to the next provider). Only ever
    expose a generic, non-identifying summary."""
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        return _STATUS_HINTS.get(code, f"the provider returned HTTP {code}")
    if isinstance(exc, httpx.TimeoutException):
        return "the provider took too long to respond"
    if isinstance(exc, httpx.RequestError):
        return "couldn't reach the provider"
    return f"{type(exc).__name__}"


# Free tiers rate-limit per minute; a short wait usually clears it.
RATE_LIMIT_RETRIES = 2
_MAX_RETRY_WAIT_S = 30.0


def _rate_limit_delay(exc: httpx.HTTPStatusError, attempt: int) -> float | None:
    """Seconds to wait before retrying a 429, or None to give up."""
    if exc.response.status_code != 429 or attempt >= RATE_LIMIT_RETRIES:
        return None
    try:
        delay = float(exc.response.headers.get("retry-after", ""))
    except ValueError:
        delay = 2.0 * 3**attempt  # 2s, then 6s
    return delay if delay <= _MAX_RETRY_WAIT_S else None


# Hard cap on the tool-call loop below -- cost/safety, a model that always
# requests a tool must never be allowed to run forever. Counts adapter
# invocations, not tool executions: the final round is reserved to force a
# text answer (its tool_calls, if any, are ignored), so at most
# MAX_TOOL_ROUNDS - 1 tool-executing rounds actually happen.
MAX_TOOL_ROUNDS = 5
# Per round: a model emitting dozens of calls at once is a runaway, not a plan.
MAX_CALLS_PER_ROUND = 8


def _emitter(queue, target_id, target, target_index, call):
    async def emit(call_id, approval_id):
        await queue.put((
            target_id,
            ToolCallEvent(
                provider=target.provider,
                model=target.model,
                name=call.name,
                arguments=call.arguments,
                target_index=target_index,
                call_id=call_id,
                approval_id=approval_id,
            ),
        ))

    return emit


async def _stream_target(
    target_index: int,
    target: Target,
    provider_messages: list[ChatMessage],
    queue: asyncio.Queue,
    tools: list[ToolDef] | None = None,
    tool_ctx: "ToolContext | None" = None,
) -> None:
    # queue items are (id(target), TargetChunk | ToolCallEvent | _DONE) --
    # id(target) (not provider/model) is the internal bookkeeping key, since
    # two targets can share the same provider+model (e.g. same model tagged
    # twice for comparison). target_index is stamped on each item for external use.
    #
    # No tools -> exactly today's behavior: one pass over the adapter's stream,
    # every chunk forwarded verbatim as it arrives. With tools, each round is
    # streamed live the same way (any text a round produces before deciding to
    # call a tool -- a "let me check that" preamble -- reaches the caller as-is,
    # same as a real assistant narrating its own tool use); only once a round's
    # *final* chunk carries no tool_calls is it treated as the answer and the
    # loop stops -- an earlier round's chunk.finished=True (the adapter ending
    # that round's stream to hand back tool_calls) is forwarded too, but it's
    # harmless: callers key the "last" finished chunk per target by target_index,
    # so a later round's finished chunk simply supersedes it.
    target_id = id(target)
    history = list(provider_messages)
    tools = target.tools if target.tools is not None else tools
    tool_ctx = target.tool_ctx if target.tool_ctx is not None else tool_ctx
    try:
        if getattr(tool_ctx, "force_first_tool", None):
            question = next((m.content for m in reversed(history) if m.role == "user"), "")
            forced = ToolCall(id="forced-0", name=tool_ctx.force_first_tool, arguments={"query": question[:500]})
            history.append(ChatMessage(role="assistant", content="", tool_calls=[forced]))
            result, status, call_id = await _run_tool_call(forced, tool_ctx, _emitter(queue, target_id, target, target_index, forced))
            await queue.put((
                target_id,
                ToolResultEvent(
                    provider=target.provider, model=target.model, call_id=call_id,
                    status=status, target_index=target_index,
                ),
            ))
            history.append(ChatMessage(role="tool", content=result, tool_call_id=forced.id))
        for round_num in range(MAX_TOOL_ROUNDS):
            last_chunk = None
            for attempt in range(RATE_LIMIT_RETRIES + 1):
                try:
                    async for chunk in target.adapter.stream_chat(history, target.model, tools=tools):
                        last_chunk = chunk
                        await queue.put((
                            target_id,
                            TargetChunk(
                                provider=target.provider,
                                model=target.model,
                                delta=chunk.delta,
                                finished=chunk.finished,
                                input_tokens=chunk.input_tokens,
                                output_tokens=chunk.output_tokens,
                                label=target.label,
                                target_index=target_index,
                            ),
                        ))
                    break
                except httpx.HTTPStatusError as exc:
                    delay = _rate_limit_delay(exc, attempt)
                    # Only retry before anything was streamed this round; a retry
                    # mid-answer would duplicate text the user already saw.
                    if last_chunk is not None or delay is None:
                        raise
                    await asyncio.sleep(delay)

            tool_calls = last_chunk.tool_calls if last_chunk else None
            if not tool_calls:
                return
            tool_calls = tool_calls[:MAX_CALLS_PER_ROUND]

            if round_num == MAX_TOOL_ROUNDS - 1:
                # Cap hit while the model is still requesting tools -- stop
                # anyway, never hang forever. Whatever text it already
                # produced this round (if any) stands as the answer.
                await queue.put((
                    target_id,
                    TargetChunk(
                        provider=target.provider,
                        model=target.model,
                        delta="\n\n(reached tool-call limit)",
                        finished=True,
                        label=target.label,
                        target_index=target_index,
                    ),
                ))
                return

            history.append(ChatMessage(role="assistant", content="", tool_calls=tool_calls))
            for call in tool_calls:
                result, status, call_id = await _run_tool_call(
                    call, tool_ctx, _emitter(queue, target_id, target, target_index, call)
                )
                await queue.put((
                    target_id,
                    ToolResultEvent(
                        provider=target.provider,
                        model=target.model,
                        call_id=call_id,
                        status=status,
                        target_index=target_index,
                    ),
                ))
                history.append(
                    ChatMessage(role="tool", content=result, tool_call_id=call.id)
                )
    except Exception as exc:  # one target's failure must not sink the others
        await queue.put((
            target_id,
            TargetChunk(
                provider=target.provider,
                model=target.model,
                delta="",
                finished=True,
                error=_safe_error_message(exc),
                label=target.label,
                target_index=target_index,
            ),
        ))
    finally:
        await queue.put((target_id, _DONE))


# Roughly 20k tokens of history. Resending an entire long conversation every
# turn costs the user real money on their own key and overflows small models.
HISTORY_CHAR_BUDGET = 80_000


def _recent_window(messages: list[ChatMessage]) -> list[ChatMessage]:
    """Newest messages that fit the budget, always starting on a user turn."""
    kept, used = [], 0
    for message in reversed(messages):
        used += len(message.content)
        if used > HISTORY_CHAR_BUDGET and kept:
            break
        kept.append(message)
    kept.reverse()
    while kept and kept[0].role != "user":
        kept.pop(0)
    return kept


async def run_once(
    target: Target,
    messages: list[ChatMessage],
    tools: list[ToolDef] | None = None,
    tool_ctx: "ToolContext | None" = None,
) -> tuple[str, TargetChunk | None]:
    """One unpersisted answer from one target, tool loop included. Returns
    (text, last finished chunk for usage). Failures come back as text."""
    queue: asyncio.Queue = asyncio.Queue()
    task = asyncio.create_task(_stream_target(0, target, messages, queue, tools, tool_ctx))
    text, last, error = "", None, None
    try:
        while True:
            _, item = await queue.get()
            if item is _DONE:
                break
            if isinstance(item, TargetChunk):
                if item.error:
                    error = item.error
                text += item.delta
                if item.finished:
                    last = item
    finally:
        if not task.done():
            task.cancel()
    if not text.strip():
        text = f"{FAILED_REPLY_PREFIX}{error or EMPTY_REPLY})"
    return text, last


async def send_message(
    db: AsyncSession,
    user_id: uuid.UUID,
    conversation_id: uuid.UUID,
    content: str,
    targets: list[Target],
    system_context: str | None = None,
    tools: list[ToolDef] | None = None,
    tool_ctx: "ToolContext | None" = None,
) -> AsyncIterator[TargetChunk | ToolCallEvent | ToolResultEvent]:
    """Persists the user message, fans out to every target concurrently, persists each reply.

    Each target streams into a shared queue from its own task; chunks are yielded
    as they arrive, interleaved across targets. One target failing doesn't stop
    the others — it's recorded as an error and persisted as a failed message.

    tools/tool_ctx are optional and shared across every target in this call (the
    caller's use_docs/use_web_search/use_deep_research flags -- or an agent's
    allowed_tools -- apply to the whole request, not per-target). Omitted, this
    is exactly today's single-pass behavior; the multi-agent path (router.py's
    _send_multi_agent_message) never passes them.
    """
    await get_conversation(db, user_id, conversation_id)
    # Only the two columns the prompt needs, not whole rows with their tool traces.
    history = (
        await db.execute(
            select(Message.role, Message.content)
            .where(Message.conversation_id == conversation_id)
            .order_by(Message.created_at)
        )
    ).all()

    group_id = uuid.uuid4()
    db.add(
        Message(
            conversation_id=conversation_id,
            role=MessageRole.USER,
            content=content,
            request_group_id=group_id,
        )
    )
    # Commit now: a turn can stream for minutes (tool calls, approval waits), and
    # an open transaction would pin one pooled connection for the whole time.
    await db.commit()

    # system_context is per-request grounding (retrieval reruns every use_docs=True
    # call) -- prepended to the provider payload only, never persisted as a Message.
    # A target's own system_context overrides the shared one for that target only.
    # A failed reply is our own error note, not something the model said.
    history_messages = _recent_window([
        ChatMessage(role=m.role.value, content=m.content)
        for m in history
        if not (m.role == MessageRole.ASSISTANT and m.content.startswith(FAILED_REPLY_PREFIX))
    ])

    queue: asyncio.Queue = asyncio.Queue()
    tasks = [
        asyncio.create_task(
            _stream_target(
                i,
                t,
                build_target_messages(history_messages, content, t, system_context),
                queue,
                tools=tools,
                tool_ctx=tool_ctx,
            )
        )
        for i, t in enumerate(targets)
    ]

    full_text: dict[int, str] = {id(t): "" for t in targets}
    errors: dict[int, str] = {}
    traces: dict[int, list[dict]] = {id(t): [] for t in targets}
    remaining = len(targets)

    try:
        while remaining > 0:
            target_id, item = await queue.get()
            if item is _DONE:
                remaining -= 1
                continue
            if isinstance(item, ToolCallEvent):
                traces[target_id].append(
                    {"call_id": item.call_id, "name": item.name, "arguments": item.arguments, "status": "running"}
                )
                yield item
                continue
            if isinstance(item, ToolResultEvent):
                for entry in traces[target_id]:
                    if entry["call_id"] == item.call_id:
                        entry["status"] = item.status
                yield item
                continue
            if item.error:
                errors[target_id] = item.error
            elif item.delta:
                full_text[target_id] += item.delta
            yield item
    finally:
        # A client that disconnects mid-stream (or mid-approval) must not leave
        # targets running, and paying for tokens, in the background.
        for task in tasks:
            if not task.done():
                task.cancel()

    await asyncio.gather(*tasks)

    # A model that returns nothing is a failure the user should see, not a blank card.
    for i, t in enumerate(targets):
        if not full_text[id(t)].strip() and id(t) not in errors:
            errors[id(t)] = EMPTY_REPLY
            yield TargetChunk(
                provider=t.provider, model=t.model, delta="", finished=True,
                error=EMPTY_REPLY, label=t.label, target_index=i,
            )

    assistant_messages = []
    for t in targets:
        key = id(t)
        text = full_text[key] or (f"{FAILED_REPLY_PREFIX}{errors[key]})" if key in errors else "")
        message = Message(
            conversation_id=conversation_id,
            role=MessageRole.ASSISTANT,
            content=text,
            provider=t.provider,
            model=t.model,
            label=t.label,
            request_group_id=group_id,
            tool_trace=[
                {k: v for k, v in entry.items() if k != "call_id"} for entry in traces[key]
            ] or None,
        )
        db.add(message)
        assistant_messages.append((t, message))

    try:
        conversation = await get_conversation(db, user_id, conversation_id)
        conversation.updated_at = datetime.now(timezone.utc)
        await db.flush()
    except (ConversationNotFoundError, IntegrityError):
        # Deleted while the answer was still streaming: nothing left to attach it to.
        await db.rollback()
        return

    # id is a client-side default (uuid.uuid4), populated on the object once
    # flush() runs the INSERT -- safe to read back right here.
    for t, message in assistant_messages:
        t.message_id = message.id
