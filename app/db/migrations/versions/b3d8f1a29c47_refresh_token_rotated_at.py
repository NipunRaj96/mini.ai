"""refresh token rotated_at

Revision ID: b3d8f1a29c47
Revises: a7c2e9d41f60
Create Date: 2026-10-11 00:30:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = 'b3d8f1a29c47'
down_revision: Union[str, Sequence[str], None] = 'a7c2e9d41f60'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("refresh_tokens", sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("refresh_tokens", "rotated_at")
