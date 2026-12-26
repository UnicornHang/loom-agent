"""Store the number of paragraphs preceding each article image."""
from alembic import op
import sqlalchemy as sa


revision = '0019_image_positions'
down_revision = '0018_collected_works'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hotspots', sa.Column('image_positions', sa.JSON(), nullable=False, server_default='[]'))


def downgrade():
    with op.batch_alter_table('hotspots') as batch:
        batch.drop_column('image_positions')
