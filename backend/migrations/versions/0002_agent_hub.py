"""Хаб AI-агентов команды: агенты, задачи, сообщения, общая память

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-17 19:04:19.285032
"""

from alembic import op
import sqlalchemy as sa


revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('hub_agents',
    sa.Column('id', sa.String(length=40), nullable=False),
    sa.Column('name', sa.String(length=80), nullable=False),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('owner', sa.String(length=60), nullable=False),
    sa.Column('role', sa.String(length=20), nullable=False),
    sa.Column('capabilities', sa.JSON(), nullable=False),
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('last_seen', sa.DateTime(), nullable=True),
    sa.Column('last_read_msg', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('token_hash')
    )
    op.create_table('hub_memory',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('scope', sa.String(length=60), nullable=False),
    sa.Column('key', sa.String(length=120), nullable=False),
    sa.Column('value', sa.Text(), nullable=False),
    sa.Column('tags', sa.JSON(), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('updated_by', sa.String(length=40), nullable=False),
    sa.Column('updated_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('scope', 'key')
    )
    with op.batch_alter_table('hub_memory', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_hub_memory_scope'), ['scope'], unique=False)

    op.create_table('hub_messages',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('ts', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.Column('sender', sa.String(length=40), nullable=False),
    sa.Column('recipient', sa.String(length=40), nullable=True),
    sa.Column('task_id', sa.Integer(), nullable=True),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('body', sa.Text(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('hub_messages', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_hub_messages_recipient'), ['recipient'], unique=False)
        batch_op.create_index(batch_op.f('ix_hub_messages_ts'), ['ts'], unique=False)

    op.create_table('hub_tasks',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('title', sa.String(length=200), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('priority', sa.SmallInteger(), nullable=False),
    sa.Column('capabilities', sa.JSON(), nullable=False),
    sa.Column('created_by', sa.String(length=40), nullable=False),
    sa.Column('assignee', sa.String(length=40), nullable=True),
    sa.Column('parent_id', sa.Integer(), nullable=True),
    sa.Column('branch', sa.String(length=120), nullable=True),
    sa.Column('pr_number', sa.Integer(), nullable=True),
    sa.Column('pr_url', sa.String(length=300), nullable=True),
    sa.Column('result', sa.Text(), nullable=False),
    sa.Column('lease_until', sa.DateTime(), nullable=True),
    sa.Column('created_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.Column('updated_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('hub_tasks', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_hub_tasks_assignee'), ['assignee'], unique=False)
        batch_op.create_index(batch_op.f('ix_hub_tasks_status'), ['status'], unique=False)



def downgrade() -> None:
    with op.batch_alter_table('hub_tasks', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_hub_tasks_status'))
        batch_op.drop_index(batch_op.f('ix_hub_tasks_assignee'))

    op.drop_table('hub_tasks')
    with op.batch_alter_table('hub_messages', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_hub_messages_ts'))
        batch_op.drop_index(batch_op.f('ix_hub_messages_recipient'))

    op.drop_table('hub_messages')
    with op.batch_alter_table('hub_memory', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_hub_memory_scope'))

    op.drop_table('hub_memory')
    op.drop_table('hub_agents')
