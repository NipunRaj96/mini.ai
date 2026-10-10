"""agents platform: skills, routines, tool trace, mcp policy

Revision ID: 21d563967929
Revises: b7985fadd477
Create Date: 2026-10-08 21:47:37.120067

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = '21d563967929'
down_revision: Union[str, Sequence[str], None] = 'b7985fadd477'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('skills',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('name', sa.String(length=64), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('instructions', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'name', name='uq_skills_user_name')
    )
    op.create_index(op.f('ix_skills_user_id'), 'skills', ['user_id'], unique=False)
    op.create_table('routines',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('prompt', sa.Text(), nullable=False),
    sa.Column('agent_id', sa.UUID(), nullable=True),
    sa.Column('provider', postgresql.ENUM(name='provider_enum', create_type=False), nullable=False),
    sa.Column('model', sa.String(), nullable=False),
    sa.Column('use_web_search', sa.Boolean(), server_default='false', nullable=False),
    sa.Column('use_docs', sa.Boolean(), server_default='false', nullable=False),
    sa.Column('schedule', sa.JSON(), nullable=False),
    sa.Column('timezone', sa.String(), server_default='UTC', nullable=False),
    sa.Column('enabled', sa.Boolean(), server_default='true', nullable=False),
    sa.Column('webhook_token', sa.String(), nullable=True),
    sa.Column('next_run_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_run_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_status', sa.String(), nullable=True),
    sa.Column('last_error', sa.String(), nullable=True),
    sa.Column('conversation_id', sa.UUID(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['agent_id'], ['agents.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['conversation_id'], ['conversations.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('webhook_token')
    )
    op.create_index(op.f('ix_routines_next_run_at'), 'routines', ['next_run_at'], unique=False)
    op.create_index(op.f('ix_routines_user_id'), 'routines', ['user_id'], unique=False)
    op.add_column('agents', sa.Column('default_provider', postgresql.ENUM(name='provider_enum', create_type=False), nullable=True))
    op.add_column('agents', sa.Column('default_model', sa.String(), nullable=True))
    op.add_column('agents', sa.Column('skill_ids', sa.JSON(), server_default='[]', nullable=False))
    op.add_column('conversations', sa.Column('has_unread', sa.Boolean(), server_default='false', nullable=False))
    op.add_column('mcp_servers', sa.Column('tool_policy', sa.String(), server_default='ask', nullable=False))
    op.add_column('mcp_servers', sa.Column('tools_cache', sa.JSON(), nullable=True))
    op.add_column('mcp_servers', sa.Column('tools_cached_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('messages', sa.Column('tool_trace', sa.JSON(), nullable=True))
    op.add_column('user_memories', sa.Column('agent_id', sa.UUID(), nullable=True))
    op.create_index(op.f('ix_user_memories_agent_id'), 'user_memories', ['agent_id'], unique=False)
    op.create_foreign_key('fk_user_memories_agent_id', 'user_memories', 'agents', ['agent_id'], ['id'], ondelete='CASCADE')


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint('fk_user_memories_agent_id', 'user_memories', type_='foreignkey')
    op.drop_index(op.f('ix_user_memories_agent_id'), table_name='user_memories')
    op.drop_column('user_memories', 'agent_id')
    op.drop_column('messages', 'tool_trace')
    op.drop_column('mcp_servers', 'tools_cached_at')
    op.drop_column('mcp_servers', 'tools_cache')
    op.drop_column('mcp_servers', 'tool_policy')
    op.drop_column('conversations', 'has_unread')
    op.drop_column('agents', 'skill_ids')
    op.drop_column('agents', 'default_model')
    op.drop_column('agents', 'default_provider')
    op.drop_index(op.f('ix_routines_user_id'), table_name='routines')
    op.drop_index(op.f('ix_routines_next_run_at'), table_name='routines')
    op.drop_table('routines')
    op.drop_index(op.f('ix_skills_user_id'), table_name='skills')
    op.drop_table('skills')
