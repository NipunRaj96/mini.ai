import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Enum, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.modules.keys.models import Provider


class Routine(Base):
    """A saved prompt that runs on its own: on a schedule, on an incoming
    webhook, or on demand. Every run posts into the routine's own conversation,
    which doubles as its inbox."""

    __tablename__ = "routines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("agents.id", ondelete="SET NULL"), nullable=True
    )
    provider: Mapped[Provider] = mapped_column(
        Enum(Provider, name="provider_enum"), nullable=False
    )
    model: Mapped[str] = mapped_column(String, nullable=False)
    use_web_search: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    use_docs: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # {"kind": "interval", "minutes": 60}
    # {"kind": "daily", "time": "09:00", "days": [0, 1, 2, 3, 4]}  (0 = Monday)
    # {"kind": "manual"}  (webhook / run-now only)
    schedule: Mapped[dict] = mapped_column(JSON, nullable=False)
    timezone: Mapped[str] = mapped_column(String, default="UTC", server_default="UTC")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    webhook_token: Mapped[str | None] = mapped_column(String, unique=True, nullable=True)
    next_run_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str | None] = mapped_column(String, nullable=True)
    last_error: Mapped[str | None] = mapped_column(String, nullable=True)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
