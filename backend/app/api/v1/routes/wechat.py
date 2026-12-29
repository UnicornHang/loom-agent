import base64
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, TypeAdapter, ValidationError
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.v1.routes import workflow_assets
from app.api.v1.routes.workflows import require_workflow
from app.api.v1.routes.workspaces import authorized_product
from app.api.v1.routes.wechat_account import decrypt
from app.db import get_db
from app.models import ArtifactVersion, User, WechatAccount, WechatDraft, WorkflowWorkspace, utcnow
from app.security import require_csrf, require_roles
from app.services import wechat
from app.services.audit import record

router = APIRouter(prefix='/contents', tags=['wechat'])


class Delivery(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    account_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=64)
    author: str = Field(default='', max_length=8)
    digest: str = Field(default='', max_length=120)
    source_url: str = Field(default='', max_length=1000)
    cover_base64: str = Field(default='', max_length=4 * 1024 * 1024)
    cover_asset_id: str = Field(default='', max_length=32)
    confirmed: Literal[True]


def article_context(db, user, artifact_id):
    article = db.get(ArtifactVersion, artifact_id)
    if not article or article.kind != 'article' or article.status != 'saved':
        raise HTTPException(404, '请先确认保存文章')
    workflow = require_workflow(article.workflow_id, db, user)
    workspace = db.get(WorkflowWorkspace, workflow.id)
    if not workspace or not workspace.rights_confirmed:
        raise HTTPException(409, '缺少素材使用确认')
    authorized_product(db, user, workspace)
    return article, workflow, workspace


def check_text(article, material, source_title):
    # Editorial hints only. This does not establish factual accuracy or originality.
    text = article.title + '\n' + '\n'.join(u['text'] for u in article.units)
    numbers = r'\d+(?:\.\d+)?[%％]?'
    new = set(re.findall(numbers, text)) - set(re.findall(numbers, material))
    source = ''.join(material.split())
    # Index the bounded source once. A matching phrase may be a legitimate quote.
    span = 32
    phrases = {source[i:i + span] for i in range(len(source) - span + 1)}
    repeated, partial = [], []
    for index, unit in enumerate(article.units, 1):
        line = ''.join(unit['text'].split())
        if len(line) >= 24 and line in source:
            repeated.append(index)
        elif any(line[i:i + span] in phrases for i in range(len(line) - span + 1)):
            partial.append(index)
    return {'new_numbers': sorted(new)[:12], 'repeated_paragraphs': repeated,
            'matching_phrases': partial, 'same_title': ''.join(article.title.split()) == ''.join(source_title.split())}


@router.get('/{artifact_id}/wechat')
def preview(artifact_id: str, db: Session = Depends(get_db), user: User = Depends(require_roles('admin', 'creator'))):
    article, workflow, workspace = article_context(db, user, artifact_id)
    account = db.get(WechatAccount, user.tenant_id)
    receipt = db.get(WechatDraft, (artifact_id, account.account_id)) if account else None
    return {'account_id': account.account_id if account and user.role == 'admin' else '',
            'account_name': account.account_name if account else '',
            'admin': user.role == 'admin', 'status': receipt.status if receipt else None,
            'source_url': workflow.hotspot.source_url, 'source_title': workflow.hotspot.title,
            'brief': workspace.wechat, **check_text(article, workspace.material, workflow.hotspot.title)}


def prepare_images(db, user, article, payload):
    keys = list(dict.fromkeys(u['image_asset_id'] for u in article.units if u.get('image_asset_id')))
    if bool(payload.cover_base64) == bool(payload.cover_asset_id) or (payload.cover_asset_id and payload.cover_asset_id not in keys):
        raise HTTPException(422, '请上传一张封面或选择本文配图')
    try:
        wechat.render(article.units, {})
        images = {}
        total = 0
        for key in keys:
            data = workflow_assets.read(article.workflow_id, key, db, user).body
            total += len(data)
            if total > 50 * 1024 * 1024:
                raise HTTPException(413, '配图合计超过 50 MB，请减少配图')
            images[key] = wechat.jpeg(data)
        if payload.cover_asset_id:
            return images[payload.cover_asset_id], images
        try:
            cover = base64.b64decode(payload.cover_base64, validate=True)
        except ValueError:
            raise HTTPException(422, '封面编码无效') from None
        return wechat.jpeg(cover), images
    except wechat.DraftError as exc:
        raise HTTPException(422, str(exc)) from None


@router.post('/{artifact_id}/wechat', dependencies=[Depends(require_csrf)])
def deliver(artifact_id: str, payload: Delivery, db: Session = Depends(get_db), user: User = Depends(require_roles('admin'))):
    article, workflow, _ = article_context(db, user, artifact_id)
    if payload.title != article.title.strip():
        raise HTTPException(409, '请核对当前保存版本的标题')
    metadata = {'title': payload.title, 'author': payload.author, 'digest': payload.digest}
    if payload.source_url:
        try:
            url = TypeAdapter(HttpUrl).validate_python(payload.source_url)
            if url.username or url.password or payload.source_url != workflow.hotspot.source_url:
                raise ValueError()
        except (ValidationError, ValueError):
            raise HTTPException(422, '来源链接无效或已变化，请重新预览或取消附加链接') from None
        metadata['content_source_url'] = payload.source_url
    key = (artifact_id, payload.account_id)
    receipt = db.get(WechatDraft, key)
    conflict = HTTPException(409, '该版本已提交或正在处理，请核对公众号草稿箱')
    if receipt and receipt.status != 'failed':
        raise conflict
    cover, images = prepare_images(db, user, article, payload)
    account = db.get(WechatAccount, user.tenant_id, with_for_update=True)
    if not account or account.account_id != payload.account_id:
        raise HTTPException(409, '公众号配置已变化，请重新打开预览')
    secret = decrypt(account)
    # Claim this version before any external write. A lost response must not trigger a retry.
    if receipt:
        claim = db.execute(update(WechatDraft).where(
            WechatDraft.artifact_id == artifact_id, WechatDraft.account_id == payload.account_id,
            WechatDraft.status == 'failed').values(status='sending', updated_at=utcnow()))
        if not claim.rowcount:
            raise conflict
    else:
        receipt = WechatDraft(artifact_id=artifact_id, account_id=payload.account_id, status='sending')
        db.add(receipt)
    try:
        record(db, user, 'wechat.submit', article.id, f'提交公众号草稿 v{article.version}')
        db.commit()
    except IntegrityError:
        db.rollback()
        raise conflict from None
    try:
        receipt.media_id = wechat.send_draft(payload.account_id, secret, metadata,
                                             article.units, cover, images)
    except wechat.DraftError as exc:
        receipt.status = 'uncertain' if exc.uncertain else 'failed'
        record(db, user, 'wechat.' + receipt.status, article.id, str(exc))
        db.commit()
        raise HTTPException(502, str(exc)) from None
    receipt.status = 'saved'
    record(db, user, 'wechat.saved', article.id, f'公众号草稿已保存 v{article.version}')
    db.commit()
    return {'status': 'saved'}
