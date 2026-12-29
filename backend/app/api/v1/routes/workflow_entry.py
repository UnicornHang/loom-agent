from typing import Literal
import hashlib
import json
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db import get_db
from app.agents.wechat import WechatBrief
from app.models import User, Hotspot, Workflow, WorkflowWorkspace, AgentEvent
from app.schemas import WorkflowRead, article_version
from app.api.v1.routes.agent_runs import Start, start
from app.api.v1.routes.workspaces import MaterialWrite
from app.security import require_roles, require_csrf

router = APIRouter(tags=['workflow-entry'])

class Entry(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra='forbid')
    title: str = Field(min_length=1, max_length=300)
    material: str = Field(min_length=20, max_length=100000)
    content_type: Literal['text', 'article', 'video']
    source_url: str | None = Field(default=None, max_length=1000)
    industry: str = Field(default='3C', min_length=1, max_length=100)
    rights_confirmed: Literal[True]
    wechat: WechatBrief | None = None

@router.post('/workflow-entry', response_model=WorkflowRead, status_code=201, dependencies=[Depends(require_csrf)])
def create(payload: Entry, idempotency_key: str = Header(min_length=8, max_length=64), db: Session = Depends(get_db), user: User = Depends(require_roles('admin', 'creator'))):
    db.refresh(user, with_for_update=True)
    if payload.wechat and payload.content_type != 'article':
        raise HTTPException(422, '公众号入口需要图文素材')
    data = payload.model_dump(exclude={'wechat'} if not payload.wechat else set())
    digest = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    existing = db.scalar(select(Workflow).where(Workflow.tenant_id == user.tenant_id, Workflow.created_by_user_id == user.id, Workflow.entry_key == idempotency_key))
    if existing:
        if existing.entry_hash != digest: raise HTTPException(409, '相同请求标识已用于不同素材')
        return existing
    hotspot = Hotspot(tenant_id=user.tenant_id, title=payload.title, summary=payload.material[:500], content_type=payload.content_type, source_url=payload.source_url, source_kind='manual', industry=payload.wechat.category if payload.wechat else payload.industry)
    db.add(hotspot); db.flush()
    workflow = Workflow(tenant_id=user.tenant_id, created_by_user_id=user.id, entry_key=idempotency_key, entry_hash=digest, hotspot_id=hotspot.id, status='in_progress', current_step='drafting' if payload.wechat or payload.content_type == 'text' else 'product_selection')
    db.add(workflow); db.flush()
    db.add(WorkflowWorkspace(workflow_id=workflow.id, revision=1, material=payload.material, rights_confirmed=True,
                             wechat=data.get('wechat')))
    db.add(AgentEvent(workflow_id=workflow.id, sequence=1, agent_type='user', event_type='manual_action', title='从素材创建工作流', summary='用户提交并确认参考素材；尚未调用模型。'))
    db.commit(); db.refresh(workflow)
    return workflow


class WriteFromArticle(BaseModel):
    model_config = ConfigDict(extra='forbid')
    source_version: str = Field(pattern='^[0-9a-f]{64}$')
    brief: WechatBrief
    rights_confirmed: Literal[True]
    billing_confirmed: Literal[True]


@router.post('/hotspots/{hotspot_id}/wechat', response_model=WorkflowRead, status_code=202,
             dependencies=[Depends(require_csrf)])
def write_article(hotspot_id: str, payload: WriteFromArticle,
                  idempotency_key: str = Header(min_length=8, max_length=64), db: Session = Depends(get_db),
                  user: User = Depends(require_roles('admin', 'creator'))):
    # Keep the original reference and enqueue exactly one charged writer job in the same transaction.
    db.refresh(user, with_for_update=True)
    digest = hashlib.sha256(json.dumps([hotspot_id, payload.model_dump()], sort_keys=True).encode()).hexdigest()
    existing = db.scalar(select(Workflow).where(Workflow.tenant_id == user.tenant_id,
        Workflow.created_by_user_id == user.id, Workflow.entry_key == idempotency_key))
    if existing:
        if existing.entry_hash != digest:
            raise HTTPException(409, '同一请求不能更改参考文章或写作要求，请重新选择文章')
        return existing
    item = db.scalar(select(Hotspot).where(Hotspot.id == hotspot_id, Hotspot.tenant_id == user.tenant_id)
                     .with_for_update())
    if not item:
        raise HTTPException(404, '未找到参考文章')
    if item.content_type != 'article' or len((item.body or '').strip()) < 20:
        raise HTTPException(422, '正文不足，请从工作流入口补充参考素材')
    if payload.source_version != article_version(item.title, item.body):
        raise HTTPException(409, '原文已更新，请重新打开并核对正文')
    workflow = Workflow(tenant_id=user.tenant_id, created_by_user_id=user.id, hotspot_id=item.id,
                        entry_key=idempotency_key, entry_hash=digest)
    db.add(workflow)
    db.flush()
    request = Start(revision=0, operation='quick', wechat=payload.brief,
                    source=MaterialWrite(revision=0, material=item.body, rights_confirmed=True))
    start(workflow.id, request, idempotency_key, db, user)
    return workflow
