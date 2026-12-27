"""Bind published Agents to their model connections independently of optional tests."""
from alembic import op
import sqlalchemy as sa

revision = '0021_agent_publication'
down_revision = '0020_hotspot_analysis'
branch_labels = depends_on = None


def upgrade():
    op.add_column('agent_configurations', sa.Column('published_fingerprint', sa.String(64), nullable=True))


def downgrade():
    with op.batch_alter_table('agent_configurations') as table:
        table.drop_column('published_fingerprint')
