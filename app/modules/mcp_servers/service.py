import asyncio
import logging
import math
import time
import uuid
from dataclasses import asdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decrypt_secret, encrypt_secret
from app.modules.mcp_servers.client import list_tools
from app.modules.mcp_servers.models import McpServer
from app.modules.mcp_servers.schemas import McpServerResponse


class McpServerNotFoundError(Exception):
    pass


def _to_response(server: McpServer) -> McpServerResponse:
    return McpServerResponse(
        id=server.id,
        name=server.name,
        connection_url=server.connection_url,
        has_token=server.encrypted_token is not None,
        is_active=server.is_active,
        tool_policy=server.tool_policy,
        tool_count=len(server.tools_cache) if server.tools_cache is not None else None,
        tool_overrides=server.tool_overrides or {},
        created_at=server.created_at,
    )


async def add_mcp_server(
    db: AsyncSession, user_id: uuid.UUID, name: str, connection_url: str, token: str | None
) -> McpServerResponse:
    server = McpServer(
        user_id=user_id,
        name=name,
        connection_url=connection_url,
        encrypted_token=encrypt_secret(token) if token else None,
    )
    db.add(server)
    await db.flush()
    return _to_response(server)


async def list_mcp_servers(db: AsyncSession, user_id: uuid.UUID) -> list[McpServerResponse]:
    rows = (await db.scalars(select(McpServer).where(McpServer.user_id == user_id))).all()
    return [_to_response(row) for row in rows]


async def get_server_row(db: AsyncSession, user_id: uuid.UUID, server_id: uuid.UUID) -> McpServer:
    server = await db.get(McpServer, server_id)
    if server is None or server.user_id != user_id:
        raise McpServerNotFoundError(server_id)
    return server


async def get_mcp_server(
    db: AsyncSession, user_id: uuid.UUID, server_id: uuid.UUID
) -> McpServerResponse:
    server = await get_server_row(db, user_id, server_id)
    return _to_response(server)


async def delete_mcp_server(db: AsyncSession, user_id: uuid.UUID, server_id: uuid.UUID) -> None:
    server = await get_server_row(db, user_id, server_id)
    await db.delete(server)
    await db.flush()


async def update_mcp_server(
    db: AsyncSession, user_id: uuid.UUID, server_id: uuid.UUID, updates: dict
) -> McpServerResponse:
    server = await get_server_row(db, user_id, server_id)
    # Explicit null on a required field means "leave it" (token null still clears).
    for field in ("name", "connection_url", "is_active", "tool_policy", "tool_overrides"):
        if field in updates and updates[field] is None:
            del updates[field]
    if "token" in updates:
        token = updates.pop("token")
        server.encrypted_token = encrypt_secret(token) if token else None
    if "connection_url" in updates:
        server.tools_cache = server.tools_cached_at = None
    for field, value in updates.items():
        setattr(server, field, value)
    await db.flush()
    await db.refresh(server)
    return _to_response(server)


async def user_owns_all_mcp_servers(
    db: AsyncSession, user_id: uuid.UUID, server_ids: list[str]
) -> bool:
    if not server_ids:
        return True
    unique_ids = set(server_ids)
    rows = (
        await db.scalars(
            select(McpServer.id).where(
                McpServer.user_id == user_id, McpServer.id.in_(unique_ids)
            )
        )
    ).all()
    return {str(row) for row in rows} == unique_ids


async def refresh_tools(db: AsyncSession, server: McpServer) -> list[dict]:
    token = decrypt_secret(server.encrypted_token) if server.encrypted_token else None
    tools = await list_tools(server.connection_url, token)
    server.tools_cache = [asdict(t) for t in tools]
    server.tools_cached_at = datetime.now(UTC)
    await db.flush()
    return server.tools_cache


async def get_tools_cached(db: AsyncSession, server: McpServer, max_age_s: int = 600) -> list[dict]:
    fresh_after = datetime.now(UTC) - timedelta(seconds=max_age_s)
    if server.tools_cache is not None and server.tools_cached_at and server.tools_cached_at > fresh_after:
        return server.tools_cache
    return await refresh_tools(db, server)


logger = logging.getLogger(__name__)

# A chat turn waits at most this long for stale tool lists, and a server that just
# failed isn't asked again for a minute -- one slow or dead server must not add
# its full timeout to every message.
_TURN_LIST_DEADLINE_S = 8
_RETRY_AFTER_S = 60
# Note: per-process memory; with several API processes each keeps its own.
_failed_at: dict[uuid.UUID, float] = {}


async def tools_for_turn(
    db: AsyncSession, servers: list[McpServer], max_age_s: int = 600
) -> dict[uuid.UUID, list[dict]]:
    """Tool lists for a chat turn, by server id. Fresh caches are used as-is; stale ones
    are refreshed together (in parallel), and a refresh that fails or runs late falls
    back to the last good list. Servers with no list at all are left out."""
    fresh_after = datetime.now(UTC) - timedelta(seconds=max_age_s)
    stale = [
        s
        for s in servers
        if not (s.tools_cache is not None and s.tools_cached_at and s.tools_cached_at > fresh_after)
        and time.monotonic() - _failed_at.get(s.id, -math.inf) >= _RETRY_AFTER_S
    ]

    async def fetch(server: McpServer):
        token = decrypt_secret(server.encrypted_token) if server.encrypted_token else None
        return await asyncio.wait_for(list_tools(server.connection_url, token), _TURN_LIST_DEADLINE_S)

    results = await asyncio.gather(*(fetch(s) for s in stale), return_exceptions=True)
    now = datetime.now(UTC)
    for server, result in zip(stale, results, strict=True):
        if isinstance(result, Exception):
            _failed_at[server.id] = time.monotonic()
            logger.warning("MCP server %s unavailable, using its last tool list: %s", server.id, type(result).__name__)
            continue
        server.tools_cache = [asdict(t) for t in result]
        server.tools_cached_at = now
        _failed_at.pop(server.id, None)
    if stale:
        await db.flush()
    return {s.id: s.tools_cache for s in servers if s.tools_cache is not None}
