"""Only illustrated article sources may be scheduled or fetched."""
from app.collectors.ranked_articles import ITHomeDaily, ThePaperHot

ADAPTERS = {cls.source_id: cls for cls in (ITHomeDaily, ThePaperHot)}
