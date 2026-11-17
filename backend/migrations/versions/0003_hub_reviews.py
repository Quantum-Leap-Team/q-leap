"""Хаб агентов: задачи-ревью (kind, review_of, verdict)

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-17 20:00:52.968061
"""

from alembic import op
import sqlalchemy as sa


revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('hub_tasks', schema=None) as batch_op:
        batch_op.add_column(sa.Column('kind', sa.String(length=10), server_default='task', nullable=False))
        batch_op.add_column(sa.Column('review_of', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('verdict', sa.String(length=10), nullable=True))
        batch_op.create_index(batch_op.f('ix_hub_tasks_review_of'), ['review_of'], unique=False)



def downgrade() -> None:
    with op.batch_alter_table('hub_tasks', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_hub_tasks_review_of'))
        batch_op.drop_column('verdict')
        batch_op.drop_column('review_of')
        batch_op.drop_column('kind')

