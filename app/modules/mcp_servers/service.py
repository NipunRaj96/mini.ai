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
