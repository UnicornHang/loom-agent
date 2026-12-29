"""Keep the writing brief and one delivery receipt per version and account."""
from alembic import op
import sqlalchemy as sa

revision = '0023_wechat_drafts'
down_revision = '0022_repair_artifact_revision'
branch_labels = depends_on = None


def upgrade():
    op.add_column('workflow_workspaces', sa.Column('wechat', sa.JSON(), nullable=True))
    op.create_table('wechat_drafts',
                    sa.Column('artifact_id', sa.String(32), sa.ForeignKey('artifact_versions.id'), primary_key=True),
                    sa.Column('account_id', sa.String(64), primary_key=True),
                    sa.Column('status', sa.String(20), nullable=False),
                    sa.Column('media_id', sa.String(512), nullable=True),
                    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False))


def downgrade():
    op.drop_table('wechat_drafts')
    with op.batch_alter_table('workflow_workspaces') as table:
        table.drop_column('wechat')
