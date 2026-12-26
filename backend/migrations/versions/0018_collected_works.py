"""Keep work metadata separate from engagement counters and large detail fields."""
from alembic import op
import sqlalchemy as sa

revision = '0018_collected_works'
down_revision = '0017_repair_entry_hash'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hotspots', sa.Column('author', sa.String(150)))
    op.add_column('hotspots', sa.Column('published_at', sa.DateTime(timezone=True)))
    op.add_column('hotspots', sa.Column('cover_url', sa.Text()))
    op.add_column('hotspots', sa.Column('tags', sa.JSON(), nullable=False, server_default='[]'))
    op.add_column('hotspots', sa.Column('body', sa.Text()))
    op.add_column('hotspots', sa.Column('image_urls', sa.JSON(), nullable=False, server_default='[]'))


def downgrade():
    with op.batch_alter_table('hotspots') as batch:
        for name in ('image_urls', 'body', 'tags', 'cover_url', 'published_at', 'author'):
            batch.drop_column(name)
