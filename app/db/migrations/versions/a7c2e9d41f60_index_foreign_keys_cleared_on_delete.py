"""index foreign keys cleared on delete

Revision ID: a7c2e9d41f60
Revises: f3a91c07d5b2
Create Date: 2026-10-10 23:30:00.000000

"""
from typing import Sequence, Union

from alembic import op


revision: str = 'a7c2e9d41f60'
down_revision: Union[str, Sequence[str], None] = 'f3a91c07d5b2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Deleting a conversation sets these to NULL; without an index Postgres scans each
    # table once per deleted message or conversation.
    op.create_index("ix_usage_events_message_id", "usage_events", ["message_id"])
    op.create_index("ix_pending_actions_conversation_id", "pending_actions", ["conversation_id"])
    op.create_index("ix_routines_conversation_id", "routines", ["conversation_id"])


def downgrade() -> None:
    op.drop_index("ix_routines_conversation_id", table_name="routines")
    op.drop_index("ix_pending_actions_conversation_id", table_name="pending_actions")
    op.drop_index("ix_usage_events_message_id", table_name="usage_events")
