"""Separate DAR sessions and encrypted register."""
from alembic import op
import sqlalchemy as sa

revision = "0040_dar"
down_revision = "0039_allocation_source"
branch_labels = depends_on = None


def upgrade():
    op.create_table("dar_register", sa.Column("id", sa.Integer(), primary_key=True),
                    sa.Column("version", sa.Integer(), nullable=False),
                    sa.Column("ciphertext", sa.Text(), nullable=False))
    op.create_table("dar_sessions", sa.Column("digest", sa.String(64), primary_key=True),
                    sa.Column("expires", sa.Integer(), nullable=False))


def downgrade():
    op.drop_table("dar_sessions")
    op.drop_table("dar_register")
