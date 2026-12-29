"""Only vetted public rankings and editorial sections may be scheduled."""
from app.collectors.channels import (FamilyNews, Relationships, Education, Parenting, ChinaNews,
    WorkerHealth, WorkerRights, WorkerSociety, GmwSchool, GmwArts, GmwTravel, GmwLife, GmwSports)
from app.collectors.ranked_articles import ITHomeDaily, ThePaperHot

SECTIONS = {cls.source_id: cls for cls in (
    Education, ChinaNews, FamilyNews, WorkerSociety, Relationships, GmwSchool, Parenting,
    WorkerHealth, GmwArts, WorkerRights, GmwLife, GmwTravel, GmwSports)}
ADAPTERS = {ITHomeDaily.source_id: ITHomeDaily, ThePaperHot.source_id: ThePaperHot, **SECTIONS}
