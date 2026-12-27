from typing import Annotated, Literal
from pydantic import BaseModel, Field

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Hotspot, User
from app.schemas import HotspotCreate, HotspotRead, HotspotDetail
from app.security import current_user, require_csrf, require_roles
from app.collectors.notes import NoteImport
from app.services.collection_scheduler import save_items
from app.services.locks import tenant_lock
from app.services.hotspot_analysis import analysis_state, analyze

router = APIRouter(prefix="/hotspots", tags=["hotspots"])


@router.post("/xiaohongshu/import", dependencies=[Depends(require_csrf)])
def import_notes(notes: Annotated[list[NoteImport], Body(min_length=1, max_length=50)],
                 db: Session = Depends(get_db), user: User = Depends(require_roles("admin"))):
    items = [note.as_item() for note in notes]
    tenant_lock(db, user.tenant_id, 'public-board-ingestion')
    counts = save_items(db, user.tenant_id, 'xiaohongshu_notes', items)
    db.commit()
    return counts


@router.get("", response_model=list[HotspotRead])
def list_hotspots(db: Session = Depends(get_db), user: User = Depends(current_user), feed_only: bool = False):
    query = select(Hotspot).where(Hotspot.tenant_id == user.tenant_id)
    if feed_only:
        query = query.where((Hotspot.content_type == 'article') | (Hotspot.source_kind == 'manual'))
    return db.scalars(query.order_by(
        Hotspot.collected_at.desc().nullslast(), Hotspot.published_at.desc().nullslast(),
        Hotspot.created_at.desc(), Hotspot.id)).all()


@router.get("/{hotspot_id}", response_model=HotspotDetail)
def read_hotspot(hotspot_id: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    row = db.scalar(select(Hotspot).where(Hotspot.id == hotspot_id, Hotspot.tenant_id == user.tenant_id))
    if not row:
        raise HTTPException(404, "热点不存在")
    return row


class AnalysisRequest(BaseModel):
    source_version: str = Field(pattern='^[0-9a-f]{64}$')
    rights_confirmed: Literal[True]


@router.get('/{hotspot_id}/analysis')
def get_analysis(hotspot_id: str, db: Session = Depends(get_db),
                 user: User = Depends(require_roles('admin', 'creator'))):
    return analysis_state(db, read_hotspot(hotspot_id, db, user))


@router.post('/{hotspot_id}/analysis', dependencies=[Depends(require_csrf)])
def run_analysis(hotspot_id: str, payload: AnalysisRequest, db: Session = Depends(get_db),
                 user: User = Depends(require_roles('admin', 'creator'))):
    item = db.scalar(select(Hotspot).where(Hotspot.id == hotspot_id, Hotspot.tenant_id == user.tenant_id)
                     .with_for_update())
    if not item:
        raise HTTPException(404, '热点不存在')
    return analyze(db, item, user, payload.source_version)


@router.post("", response_model=HotspotRead, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(require_csrf)])
def create_hotspot(payload: HotspotCreate, db: Session = Depends(get_db),
                   user: User = Depends(require_roles("admin", "creator"))):
    hotspot = Hotspot(**payload.model_dump(), source_kind="manual", tenant_id=user.tenant_id)
    db.add(hotspot)
    db.commit()
    db.refresh(hotspot)
    return hotspot
