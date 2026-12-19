"""Shared work allocations and feedback history."""
import sqlalchemy as sa
from alembic import op

revision = "0038_work_allocations"
down_revision = "0037_auction_lot_history"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "work_allocations",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("record", sa.JSON, nullable=False),
    )


def downgrade():
    op.drop_table("work_allocations")
