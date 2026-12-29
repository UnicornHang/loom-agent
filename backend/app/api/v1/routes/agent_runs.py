from fastapi import APIRouter, Depends, Header, HTTPException, Request, Query
from pydantic import BaseModel, Field, model_validator
from typing import Literal
from datetime import timedelta, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db import get_db
from app.agents.wechat import WechatBrief
from app.models import AgentRun, RunEvent, AgentConfiguration, OutboxTask, User, ModelConnection, BudgetPolicy
from app.security import current_user, require_csrf
from app.api.v1.routes.workspaces import editable, authorized_product, advance, event, MaterialWrite
from app.api.v1.routes.workflows import require_workflow
from app.api.v1.routes.agent_configs import require_current_connections

router = APIRouter(tags=['agent-runs'])

def read(run):
    result = {key: getattr(run, key) for key in ('id', 'workflow_id', 'configuration_id', 'workspace_revision', 'status', 'error', 'created_at')}
    result['operation'] = run.snapshot.get('edit_request', {}).get('operation', 'draft')
    return result

class Start(BaseModel):
    revision: int = Field(ge=0)
    artifact_id: str | None = None
    unit_id: str | None = None
    instruction: str = Field(default='', max_length=2000)
    operation: Literal['draft', 'review', 'quick'] = 'draft'

    source: MaterialWrite | None = None
    wechat: WechatBrief | None = None

    @model_validator(mode='after')
    def local_edit(self):
        if self.operation == 'quick':
            if self.artifact_id or self.unit_id or self.instruction or (self.source and self.source.revision != self.revision):
                raise ValueError('直接成稿需要当前版本的参考素材')
            return self
        if self.wechat is not None:
            raise ValueError('公众号写作仅适用于直接成稿')
        if self.source is not None:
            raise ValueError('此操作不接受新素材')
        if self.operation == 'review':
            if not self.artifact_id or self.unit_id or self.instruction: raise ValueError('审核需要稿件ID，不能同时指定修改目标')
            return self
        if any([self.artifact_id, self.unit_id, self.instruction]) and not all([self.artifact_id, self.unit_id, self.instruction.strip()]):
            raise ValueError('局部修改需要指定稿件、段落和修改描述')
        return self

@router.post('/workflows/{workflow_id}/agent-runs', status_code=202, dependencies=[Depends(require_csrf)])
def start(workflow_id: str, payload: Start, idempotency_key: str = Header(min_length=8, max_length=64), db: Session = Depends(get_db), user: User = Depends(current_user)):
    workflow, workspace = editable(db, workflow_id, user)
    request_data = payload.model_dump(exclude={'revision', 'source'})
    if not payload.wechat:
        request_data.pop('wechat')
    quick = payload.operation == 'quick'
    existing = db.scalar(select(AgentRun).where(AgentRun.workflow_id == workflow_id, AgentRun.request_key == idempotency_key))
    if existing:
        if existing.snapshot.get('input_revision', existing.workspace_revision) != payload.revision: raise HTTPException(409, '重复请求的输入版本不一致')
        if existing.snapshot.get('edit_request') != request_data or (payload.source and payload.source.material != existing.snapshot['material']): raise HTTPException(409, '同一幂等键不能用于不同请求')
        return read(existing)
    authorized_product(db, user, workspace)
    if workspace.wechat and not payload.artifact_id and not payload.wechat:
        raise HTTPException(422, '公众号初稿请指定题材和写作方式')
    if quick:
        if payload.wechat and workspace.product_id:
            raise HTTPException(409, '公众号改写不带产品，请重新确认素材后再试')
        if workflow.hotspot.content_type not in ('text', 'article') or workflow.current_step not in ('material_review', 'product_selection', 'drafting'):
            raise HTTPException(409, '仅未完成的文字或图文工作流可直接成稿')
        if workspace.revision != payload.revision:
            raise HTTPException(409, '工作流已变化，请刷新')
        if workflow.current_step == 'material_review':
            if not payload.source:
                raise HTTPException(422, '请先确认素材使用权限')
            advance(db, workspace, payload.revision, material=payload.source.material, rights_confirmed=True)
            workflow.status = 'in_progress'
            event(db, workflow, '参考素材已确认', '生成公众号稿件。' if payload.wechat else '直接生成一篇纯文字稿。')
        elif payload.source or not workspace.rights_confirmed:
            raise HTTPException(409, '请使用已确认的素材')
        elif workflow.current_step == 'product_selection':
            advance(db, workspace, payload.revision, product_id=None, product_snapshot=None)
        workflow.current_step = 'drafting'
        if payload.wechat:
            workspace.wechat = request_data['wechat']
    elif workspace.revision != payload.revision or workflow.current_step not in ('drafting', 'storyboarding'): raise HTTPException(409, '请确认素材和当前创作步骤，刷新后重试')
    pending = db.scalar(select(AgentRun.id).where(AgentRun.workflow_id == workflow_id, AgentRun.status.in_(['queued', 'running'])))
    if pending: raise HTTPException(409, '已有生成任务正在执行')
    agent_type = 'screenwriter' if workflow.hotspot.content_type == 'video' else 'writer'
    if workflow.current_step == 'storyboarding': agent_type = 'storyboard'
    if payload.operation == 'review': agent_type = 'reviewer'
    configuration = db.scalar(select(AgentConfiguration).where(AgentConfiguration.tenant_id == user.tenant_id, AgentConfiguration.agent_type == agent_type, AgentConfiguration.status == 'published'))
    if configuration is None: raise HTTPException(409, '请先在「Agent 配置 → Agent 管理 → 文章创作」保存并发布。' if agent_type == 'writer' else '请先发布对应创作 Agent 的配置')
    config = configuration.configuration
    if config.get('allowed_tools'): raise HTTPException(409, '当前创作执行器尚不支持工具调用')
    connections = [db.get(ModelConnection, i) for i in [config.get('primary_model_id'), config.get('fallback_model_id')] if i]
    if not connections or any(not c or c.tenant_id != user.tenant_id or not c.enabled or c.options.get('capability', 'text') != 'text' for c in connections): raise HTTPException(409, '模型已停用或不存在')
    require_current_connections(db, configuration, connections)
    policy = db.get(BudgetPolicy, user.tenant_id)
    if not policy or policy.daily_limit_micros <= 0: raise HTTPException(409, '请先配置团队每日预算')
    if quick:
        connections = connections[:1]
        options = connections[0].options
        if not options.get('input_price') or not options.get('output_price'):
            raise HTTPException(409, '请在「模型连接」填写写作模型的输入、输出价格，再重新发布文章创作。')
        if options.get('currency', 'CNY') != policy.currency:
            raise HTTPException(409, '写作模型计价币种与每日预算不一致')
        config = {**config, 'max_tokens': min(config['max_tokens'], 4096)}
    snapshot = {'input_revision': payload.revision, 'configuration': config, 'connections': [{'id': c.id, 'name': c.name, 'base_url': c.base_url, 'model_name': c.model_name, 'encrypted_key': c.encrypted_key, 'options': c.options} for c in connections],
                'material': workspace.material, 'industry': workflow.hotspot.industry, 'product': workspace.product_snapshot, 'user_id': user.id, 'tenant_id': user.tenant_id, 'step': workflow.current_step, 'kind': 'storyboard' if workflow.current_step == 'storyboarding' else 'script' if workflow.hotspot.content_type == 'video' else 'article'}
    if workspace.topic_snapshot and agent_type == 'writer':
        snapshot['topic'] = workspace.topic_snapshot
    if workspace.wechat:
        snapshot['wechat'] = workspace.wechat
        snapshot['industry'] = workspace.wechat['category']
        snapshot['source_title'] = workflow.hotspot.title
        published = workflow.hotspot.published_at
        if published:
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
            snapshot['publication_date'] = published.astimezone(timezone(timedelta(hours=8))).date().isoformat()
    if workflow.current_step == 'storyboarding':
        from app.models import ArtifactVersion
        script = db.scalar(select(ArtifactVersion).where(ArtifactVersion.workflow_id == workflow_id, ArtifactVersion.kind == 'script', ArtifactVersion.status == 'approved').order_by(ArtifactVersion.version.desc()).limit(1))
        if not script: raise HTTPException(409, '请先确认剧本')
        snapshot['approved_script'] = {'id': script.id, 'hash': script.content_hash, 'title': script.title, 'units': script.units}
    snapshot['edit_request'] = request_data
    if payload.artifact_id:
        from app.models import ArtifactVersion
        artifact = db.get(ArtifactVersion, payload.artifact_id)
        if not artifact or artifact.workflow_id != workflow_id or artifact.workspace_revision != workspace.revision or artifact.status == 'stale': raise HTTPException(409, '请先保存并选择当前稿件')
        if payload.operation != 'review' and not any(u['id'] == payload.unit_id for u in artifact.units): raise HTTPException(422, '修改目标段落不存在')
        snapshot['base_artifact'] = {'id': artifact.id, 'content_hash': artifact.content_hash, 'title': artifact.title, 'units': artifact.units}
    run = AgentRun(workflow_id=workflow_id, request_key=idempotency_key, configuration_id=configuration.id, workspace_revision=workspace.revision, snapshot=snapshot)
    db.add(run); db.flush()
    db.add(OutboxTask(run_id=run.id))
    db.add(RunEvent(run_id=run.id, sequence=1, kind='queued', summary='任务已排队，已固定配置和参考素材。'))
    db.commit(); db.refresh(run)
    return read(run)

@router.get('/workflows/{workflow_id}/agent-runs')
def runs(workflow_id: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    require_workflow(workflow_id, db, user)
    return [read(r) for r in db.scalars(select(AgentRun).where(AgentRun.workflow_id == workflow_id).order_by(AgentRun.created_at.desc()))]

@router.post('/agent-runs/{run_id}/cancel', dependencies=[Depends(require_csrf)])
def cancel(run_id: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    run = db.get(AgentRun, run_id)
    if not run: raise HTTPException(404, '任务不存在')
    if user.role not in ('admin', 'creator'): raise HTTPException(403, '没有任务操作权限')
    require_workflow(run.workflow_id, db, user)
    db.refresh(run, with_for_update=True)
    if run.status not in ('queued', 'running'): raise HTTPException(409, '任务已结束，不能取消')
    run.status = 'cancelled'; run.error = '用户取消任务；已发出的模型请求可能仍产生费用，后续结果不会提交。'
    from sqlalchemy import func
    sequence = db.scalar(select(func.max(RunEvent.sequence)).where(RunEvent.run_id == run_id)) or 0
    db.add(RunEvent(run_id=run_id, sequence=sequence + 1, kind='cancelled', summary=run.error))
    db.commit()
    return read(run)

@router.get('/agent-runs/{run_id}/events')
def events(run_id: str, after: int = Query(default=0, ge=0), db: Session = Depends(get_db), user: User = Depends(current_user)):
    run = db.get(AgentRun, run_id)
    if not run: raise HTTPException(404, '任务不存在')
    require_workflow(run.workflow_id, db, user)
    from app.models import WorkflowWorkspace
    workspace = db.get(WorkflowWorkspace, run.workflow_id)
    if workspace: authorized_product(db, user, workspace)
    return [{'id': e.id, 'sequence': e.sequence, 'kind': e.kind, 'summary': e.summary, 'created_at': e.created_at} for e in db.scalars(select(RunEvent).where(RunEvent.run_id == run_id, RunEvent.sequence > after).order_by(RunEvent.sequence))]

@router.get('/agent-runs/{run_id}/events/stream')
def stream(run_id: str, request: Request, after: int = Query(default=0, ge=0), last_event_id: str | None = Header(default=None), db: Session = Depends(get_db), user: User = Depends(current_user)):
    import json
    import time
    from fastapi.responses import StreamingResponse
    from app.security import current_session
    events(run_id, after, db, user)
    try: cursor = max(after, int(last_event_id or 0))
    except ValueError: raise HTTPException(422, '无效的事件游标') from None
    def generate():
        nonlocal cursor
        for _ in range(30):
            db.rollback()
            try:
                db.expire_all()
                active = current_user(current_session(request, db), db)
                rows = events(run_id, cursor, db, active)
            except HTTPException:
                yield 'event: access_revoked\ndata: {}\n\n'
                return
            for row in rows:
                cursor = row['sequence']
                yield f'id: {cursor}\ndata: {json.dumps(row, ensure_ascii=False, default=str)}\n\n'
            run = db.get(AgentRun, run_id)
            if run.status not in ('queued', 'running'):
                yield 'event: finished\ndata: {}\n\n'
                return
            yield ': heartbeat\n\n'
            time.sleep(1)
    return StreamingResponse(generate(), media_type='text/event-stream', headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})
