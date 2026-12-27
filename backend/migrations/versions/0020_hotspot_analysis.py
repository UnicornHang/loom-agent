"""Cache article analyses separately from the topic selected for each workflow."""
from alembic import op
import sqlalchemy as sa

revision = '0020_hotspot_analysis'
down_revision = '0019_image_positions'
branch_labels = depends_on = None
depends_on = None


def upgrade():
    op.add_column('hotspots', sa.Column('analysis', sa.JSON(), nullable=True))
    op.add_column('workflow_workspaces', sa.Column('topic_snapshot', sa.JSON(), nullable=True))


def downgrade():
    with op.batch_alter_table('workflow_workspaces') as table:
        table.drop_column('topic_snapshot')
    with op.batch_alter_table('hotspots') as table:
        table.drop_column('analysis')
