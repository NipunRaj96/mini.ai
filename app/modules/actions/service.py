import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.actions.models import PendingAction
from app.modules.actions.schemas import ActivityEvent, PendingActionResponse
from app.modules.chat.models import Conversation, Message, MessageRole
from app.modules.mcp_servers.models import McpServer

PENDING_TTL = timedelta(days=7)
MAX_RESULT_CHARS = 8000


async def _expire_stale(db: AsyncSession, user_id: uuid.UUID) -> None:
    await db.execute(
        update(PendingAction)
        .where(
            PendingAction.user_id == user_id,
            PendingAction.status == "pending",
            PendingAction.created_at < datetime.now(timezone.utc) - PENDING_TTL,
        )
        .values(status="expired")
    )


async def _server_names(db: AsyncSession, user_id: uuid.UUID) -> dict[uuid.UUID, str]:
    rows = await db.execute(select(McpServer.id, McpServer.name).where(McpServer.user_id == user_id))
    return dict(rows.all())


def _to_response(action: PendingAction, names: dict) -> PendingActionResponse:
    return PendingActionResponse(
        id=action.id,
        routine_id=action.routine_id,
        conversation_id=action.conversation_id,
        server_id=action.server_id,
        server_name=names.get(action.server_id, "Removed server"),
        tool_name=action.tool_name,
        arguments=action.arguments,
        status=action.status,
        result=action.result,
        created_at=action.created_at,
        decided_at=action.decided_at,
    )


async def list_actions(
    db: AsyncSession, user_id: uuid.UUID, status: str | None = None, limit: int = 100
) -> list[PendingActionResponse]:
    await _expire_stale(db, user_id)
    query = select(PendingAction).where(PendingAction.user_id == user_id)
    if status:
        query = query.where(PendingAction.status == status)
    rows = (await db.scalars(query.order_by(PendingAction.created_at.desc()).limit(limit))).all()
    names = await _server_names(db, user_id)
    return [_to_response(a, names) for a in rows]


async def decide(db: AsyncSession, user_id: uuid.UUID, action_id: uuid.UUID, approve: bool) -> bool:
    """Atomic pending -> running/denied claim. False if it isn't pending (unknown,
    someone else's, already decided, expired), which is what makes an approved
    action run at most once even under double clicks or replays."""
    await _expire_stale(db, user_id)
    result = await db.execute(
        update(PendingAction)
        .where(
            PendingAction.id == action_id,
            PendingAction.user_id == user_id,
            PendingAction.status == "pending",
        )
        .values(status="running" if approve else "denied", decided_at=datetime.now(timezone.utc))
        .returning(PendingAction.id)
    )
    return result.scalar_one_or_none() is not None


async def execute_action(db: AsyncSession, action_id: uuid.UUID) -> None:
    """Runs an approved (status=running) action at most once and posts the
    outcome into its conversation. A crash mid-call leaves it 'executing'."""
    from app.modules.chat.turn import call_mcp_tool  # chat.turn imports this module's models

    claimed = await db.execute(
        update(PendingAction)
        .where(PendingAction.id == action_id, PendingAction.status == "running")
        .values(status="executing")
        .returning(PendingAction.id)
    )
    if claimed.scalar_one_or_none() is None:
        return  # already executed (or never approved): a re-delivered job must not run it again
    await db.commit()
    action = await db.get(PendingAction, action_id)
    server = await db.get(McpServer, action.server_id)
    result = (
        await call_mcp_tool(server, action.tool_name, action.arguments)
        if server is not None
        else "tool failed: the server was removed"
    )
    if len(result) > MAX_RESULT_CHARS:
        result = result[:MAX_RESULT_CHARS] + "… (truncated)"
    action.status = "failed" if result.startswith("tool failed") else "done"
    action.result = result

    conversation = await db.get(Conversation, action.conversation_id) if action.conversation_id else None
    if conversation is not None:
        label = f"{server.name} · {action.tool_name}" if server else action.tool_name
        heading = "Approved action ran" if action.status == "done" else "Approved action failed"
        db.add(
            Message(
                conversation_id=conversation.id,
                role=MessageRole.ASSISTANT,
                content=f"**{heading}:** {label}\n\n{result}",
                tool_trace=[{"name": action.tool_name, "arguments": action.arguments, "status": "ok" if action.status == "done" else "failed"}],
            )
        )
        conversation.has_unread = True
        conversation.updated_at = datetime.now(timezone.utc)
    await db.commit()


async def recent_activity(db: AsyncSession, user_id: uuid.UUID, limit: int = 50) -> list[ActivityEvent]:
    rows = await db.execute(
        select(Message.created_at, Message.tool_trace, Conversation.id, Conversation.title)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Conversation.user_id == user_id, Message.tool_trace.is_not(None))
        .order_by(Message.created_at.desc())
        .limit(limit)
    )
    events = [
        ActivityEvent(
            at=at, kind="tool", name=entry.get("name", "?"), status=entry.get("status", "ok"),
            conversation_id=conv_id, conversation_title=title,
        )
        for at, trace, conv_id, title in rows.all()
        for entry in trace or []
    ]
    actions = await list_actions(db, user_id, limit=limit)
    wanted = {a.conversation_id for a in actions if a.conversation_id}
    titles = dict(
        (await db.execute(select(Conversation.id, Conversation.title).where(Conversation.id.in_(wanted)))).all()
    ) if wanted else {}
    for action in actions:
        events.append(
            ActivityEvent(
                at=action.decided_at or action.created_at, kind="approval",
                name=f"{action.server_name} · {action.tool_name}", status=action.status,
                conversation_id=action.conversation_id, conversation_title=titles.get(action.conversation_id),
            )
        )
    events.sort(key=lambda e: e.at, reverse=True)
    return events[:limit]
