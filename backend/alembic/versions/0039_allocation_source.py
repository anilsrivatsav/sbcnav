"""Identify imported rows independently of repeated serial numbers."""
from alembic import op
import sqlalchemy as sa

revision = "0039_allocation_source"
down_revision = "0038_work_allocations"
branch_labels = depends_on = None


def upgrade():
    op.add_column("work_allocations", sa.Column("source", sa.String(40)))
    op.create_index("uq_allocation_source", "work_allocations", ["source"], unique=True)


def downgrade():
    op.drop_index("uq_allocation_source", table_name="work_allocations")
    op.drop_column("work_allocations", "source")
