"""messages created_at uses clock_timestamp

Revision ID: ab3f24780f95
Revises: 5467eb009835
Create Date: 2026-10-09 02:08:26.643835

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'ab3f24780f95'
down_revision: Union[str, Sequence[str], None] = '5467eb009835'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.alter_column("messages", "created_at", server_default=sa.text("clock_timestamp()"))


def downgrade() -> None:
    """Downgrade schema."""
    op.alter_column("messages", "created_at", server_default=sa.text("now()"))
