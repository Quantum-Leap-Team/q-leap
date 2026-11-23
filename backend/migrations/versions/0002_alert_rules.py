"""Проактивные правила алертов (alert_rules)

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-23
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "alert_rules",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("company_id", sa.String(64), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("factor", sa.String(40), nullable=False, server_default="any"),
        sa.Column("min_relevance", sa.Integer(), nullable=False, server_default="65"),
        sa.Column("impact_filter", sa.String(20), nullable=False, server_default="risk"),
        sa.Column("channel", sa.String(20), nullable=False, server_default="in_app"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("1")),
        sa.Column("created_by", sa.String(64), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_alert_rules_company", "alert_rules", ["company_id"])


def downgrade() -> None:
    op.drop_index("ix_alert_rules_company", table_name="alert_rules")
    op.drop_table("alert_rules")
