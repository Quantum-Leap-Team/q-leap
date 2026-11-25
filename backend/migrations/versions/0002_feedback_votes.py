"""Один подтверждённый голос на пользователя и разбор."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Старые строки остаются в базе. У них нет подтверждённого автора.
    op.add_column("feedback", sa.Column("voter_login", sa.String(40), nullable=True))
    op.create_index("uq_feedback_voter_insight", "feedback", ["voter_login", "insight_id"], unique=True)
    op.create_index("ix_feedback_company_ts", "feedback", ["company_id", "ts"])


def downgrade() -> None:
    op.drop_index("ix_feedback_company_ts", table_name="feedback")
    op.drop_index("uq_feedback_voter_insight", table_name="feedback")
    op.drop_column("feedback", "voter_login")
