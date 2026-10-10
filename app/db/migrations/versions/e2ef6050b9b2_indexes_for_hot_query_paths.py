"""indexes for hot query paths

Revision ID: e2ef6050b9b2
Revises: ab3f24780f95
Create Date: 2026-10-09 02:24:39.770098

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'e2ef6050b9b2'
down_revision: Union[str, Sequence[str], None] = 'ab3f24780f95'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index("ix_messages_conversation_created", "messages", ['conversation_id', 'created_at'])
    op.create_index("ix_conversations_user_updated", "conversations", ['user_id', 'updated_at'])
    op.create_index("ix_provider_keys_user_provider", "provider_keys", ['user_id', 'provider'])
    op.create_index("ix_chunks_document_id", "chunks", ['document_id'])
    op.create_index("ix_documents_user_id", "documents", ['user_id'])
    op.create_index("ix_agents_user_id", "agents", ['user_id'])
    op.create_index("ix_mcp_servers_user_id", "mcp_servers", ['user_id'])
    op.create_index("ix_usage_events_user_created", "usage_events", ['user_id', 'created_at'])
    op.create_index("ix_pending_actions_user_status", "pending_actions", ['user_id', 'status'])
    # Superseded by the (user_id, status) composite.
    op.drop_index("ix_pending_actions_status", table_name="pending_actions")


def downgrade() -> None:
    """Downgrade schema."""
    op.create_index("ix_pending_actions_status", "pending_actions", ["status"])
    op.drop_index("ix_messages_conversation_created", table_name="messages")
    op.drop_index("ix_conversations_user_updated", table_name="conversations")
    op.drop_index("ix_provider_keys_user_provider", table_name="provider_keys")
    op.drop_index("ix_chunks_document_id", table_name="chunks")
    op.drop_index("ix_documents_user_id", table_name="documents")
    op.drop_index("ix_agents_user_id", table_name="agents")
    op.drop_index("ix_mcp_servers_user_id", table_name="mcp_servers")
    op.drop_index("ix_usage_events_user_created", table_name="usage_events")
    op.drop_index("ix_pending_actions_user_status", table_name="pending_actions")
