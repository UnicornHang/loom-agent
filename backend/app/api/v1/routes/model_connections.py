from datetime import datetime
import hashlib
import json
from time import monotonic

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Literal
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import ModelConnection, User
from app.security import require_csrf, require_roles
from app.services.model_secrets import cipher
from app.services.audit import record
from app.services import model_gateway

router = APIRouter(prefix="/model-connections", tags=["models"])


class ConnectionOptions(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    capability: Literal['text', 'vision', 'image', 'audio', 'embedding'] = 'text'
    input_price: float = Field(default=0, ge=0, le=100000)
    output_price: float = Field(default=0, ge=0, le=100000)
    currency: Literal['CNY', 'USD'] = 'CNY'


class ConnectionWrite(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(max_length=500)
    model_name: str = Field(min_length=1, max_length=200)
    api_key: str | None = Field(default=None, max_length=4096)
    enabled: bool = False
    options: ConnectionOptions = Field(default_factory=ConnectionOptions)
    revision: str | None = Field(default=None, exclude=True)

    @field_validator('api_key')
    @classmethod
    def validate_key(cls, value):
        if value and any(not 33 <= ord(c) <= 126 for c in value):
            raise ValueError('密钥不能包含空格、换行或非 ASCII 字符')
        return value

    @field_validator("base_url")
    @classmethod
    def validate_url(cls, value):
        try:
            model_gateway.endpoint(value)
        except model_gateway.ModelCallError as exc:
            raise ValueError(str(exc)) from None
        return value.rstrip("/")


class ConnectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    base_url: str
    model_name: str
    enabled: bool
    options: dict
    created_at: datetime
    revision: str


def revision(row):
    state = [row.id, row.name, row.base_url, row.model_name, row.enabled, row.options, row.encrypted_key]
    return hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()


def public(row):
    return {
        **{field: getattr(row, field) for field in ConnectionRead.model_fields if field != 'revision'},
        'revision': revision(row),
    }


def selected(db, user, connection_id, expected):
    row = db.scalar(select(ModelConnection).where(
        ModelConnection.id == connection_id, ModelConnection.tenant_id == user.tenant_id
    ).with_for_update())
    if row is None:
        raise HTTPException(404, '模型连接不存在')
    if expected is not None and expected != revision(row):
        raise HTTPException(409, '连接已被修改，请刷新后重试')
    return row


@router.get("", response_model=list[ConnectionRead])
def list_connections(db: Session = Depends(get_db), user: User = Depends(require_roles("admin"))):
    rows = db.scalars(select(ModelConnection).where(ModelConnection.tenant_id == user.tenant_id)
                      .order_by(ModelConnection.created_at.desc()))
    return [public(row) for row in rows]


@router.post("", response_model=ConnectionRead, status_code=201, dependencies=[Depends(require_csrf)])
def create_connection(payload: ConnectionWrite, db: Session = Depends(get_db), user: User = Depends(require_roles("admin"))):
    if not payload.api_key or not payload.api_key.strip():
        raise HTTPException(422, "新建连接需要 API Key")
    row = ModelConnection(**payload.model_dump(exclude={"api_key"}), tenant_id=user.tenant_id,
                          encrypted_key=cipher().encrypt(payload.api_key.encode()).decode())
    db.add(row)
    db.flush()
    record(db, user, 'model.created', row.id, '创建模型连接；凭据加密保存')
    db.commit()
    db.refresh(row)
    return public(row)


@router.put("/{connection_id}", response_model=ConnectionRead, dependencies=[Depends(require_csrf)])
def update_connection(connection_id: str, payload: ConnectionWrite, db: Session = Depends(get_db), user: User = Depends(require_roles("admin"))):
    row = selected(db, user, connection_id, payload.revision)
    if payload.base_url != row.base_url and not payload.api_key:
        raise HTTPException(422, '修改基础地址时必须重新填写 API Key')
    for key, value in payload.model_dump(exclude={"api_key"}).items():
        setattr(row, key, value)
    if payload.api_key and payload.api_key.strip():
        row.encrypted_key = cipher().encrypt(payload.api_key.encode()).decode()
    record(db, user, 'model.updated', row.id, '修改模型连接，已有配置测试需按新连接重新校验')
    db.commit()
    db.refresh(row)
    return public(row)


class Probe(BaseModel):
    revision: str


@router.post('/{connection_id}/test', dependencies=[Depends(require_csrf)])
def test_connection(connection_id: str, payload: Probe, db: Session = Depends(get_db),
                    user: User = Depends(require_roles('admin'))):
    row = selected(db, user, connection_id, payload.revision)
    capability = row.options.get('capability', 'text')
    if not row.enabled or capability not in ('text', 'embedding'):
        raise HTTPException(409, '仅可测试已启用的文本或嵌入连接')
    try:
        key = cipher().decrypt(row.encrypted_key.encode()).decode()
    except Exception:
        raise HTTPException(409, '密钥无法读取，请检查部署密钥或重新填写 API Key') from None
    messages = [{'role': 'user', 'content': 'Reply only OK'}]
    limit = 0 if capability == 'embedding' else 512
    url, model = row.base_url, row.model_name
    record(db, user, 'model.test_started', connection_id, '开始模型连通测试')
    db.commit()
    start = monotonic()
    try:
        if capability == 'embedding':
            result = model_gateway.embed(url, key, model, messages[0]['content'])
        else:
            result = model_gateway.complete(url, key, model, messages, limit, 0.7, 30)
    except Exception as exc:
        reason = str(exc) if isinstance(exc, model_gateway.ModelCallError) else '模型调用失败'
        record(db, user, 'model.test_failed', connection_id, reason)
        db.commit()
        raise HTTPException(502, reason) from None
    elapsed = round((monotonic() - start) * 1000)
    record(db, user, 'model.test_passed', connection_id, f'连通测试成功，耗时 {elapsed} ms')
    db.commit()
    return {'elapsed_ms': elapsed, 'dimensions': len(result['embedding']) if not limit else None}
