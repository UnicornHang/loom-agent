"""Repair installations that applied 0007 before the artifact revision was added."""
from alembic import op
import sqlalchemy as sa

revision = '0022_repair_artifact_revision'
down_revision = '0021_agent_publication'
branch_labels = depends_on = None


def upgrade():
    columns = sa.inspect(op.get_bind()).get_columns('artifact_versions')
    if not any(column['name'] == 'workspace_revision' for column in columns):
        op.add_column('artifact_versions', sa.Column('workspace_revision', sa.Integer(),
                                                     nullable=False, server_default='0'))


def downgrade():
    # 0007 owns this column, including on a fresh installation.
    pass
