"""message label and document progress

Revision ID: f3a91c07d5b2
Revises: e2ef6050b9b2
Create Date: 2026-10-10 20:10:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = 'f3a91c07d5b2'
down_revision: Union[str, Sequence[str], None] = 'e2ef6050b9b2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("messages", sa.Column("label", sa.String(), nullable=True))
    op.add_column("documents", sa.Column("progress", sa.Integer(), nullable=False, server_default="0"))
    # Documents that finished before this column existed.
    op.execute("UPDATE documents SET progress = 100 WHERE status = 'READY'")
    # Failed uploads used to carry the parser's raw message; failed files are now listed, so say it plainly.
    op.execute(
        "UPDATE documents SET error_message = 'Couldn''t read this file. It may be damaged, "
        "password-protected or only scanned images.' WHERE status = 'FAILED'"
    )


def downgrade() -> None:
    op.drop_column("documents", "progress")
    op.drop_column("messages", "label")
