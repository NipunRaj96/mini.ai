import uuid
from datetime import datetime

from sqlalchemy import Index, JSON, Boolean, DateTime, ForeignKey, LargeBinary, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class McpServer(Base):
    __tablename__ = "mcp_servers"
    __table_args__ = (Index("ix_mcp_servers_user_id", "user_id"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    connection_url: Mapped[str] = mapped_column(String, nullable=False)
    encrypted_token: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # "ask": every call from this server waits for the user's approval.
    # "auto": calls run without asking (for read-only servers the user trusts).
    tool_policy: Mapped[str] = mapped_column(String, default="ask", server_default="ask")
    # Per-tool override of tool_policy: {"tool_name": "auto" | "ask" | "deny"}.
    tool_overrides: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    tools_cache: Mapped[list | None] = mapped_column(JSON, nullable=True)
    tools_cached_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
