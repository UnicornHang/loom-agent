"""Tenant-scoped credentials for the draft destination."""
from alembic import op
import sqlalchemy as sa

revision = '0024_wechat_accounts'
down_revision = '0023_wechat_drafts'
branch_labels = depends_on = None


def upgrade():
    op.create_table('wechat_accounts',
                    sa.Column('tenant_id', sa.String(32), primary_key=True),
                    sa.Column('account_id', sa.String(64), nullable=False),
                    sa.Column('account_name', sa.String(80), nullable=False),
                    sa.Column('encrypted_secret', sa.Text(), nullable=False),
                    sa.Column('revision', sa.String(32), nullable=False))


def downgrade():
    op.drop_table('wechat_accounts')
