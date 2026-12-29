from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User, WechatAccount, new_id
from app.security import require_csrf, require_roles
from app.services import wechat
from app.services.audit import record
from app.services.model_secrets import cipher

router = APIRouter(prefix='/wechat-account', tags=['wechat'])
CONFLICT = '公众号配置已变更，请关闭并重新打开设置'


class AccountWrite(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    account_id: str = Field(min_length=3, max_length=64, pattern='^[A-Za-z0-9_-]+$')
    account_name: str = Field(min_length=1, max_length=80)
    secret: SecretStr | None = Field(default=None, max_length=256)
    revision: str = Field(default='', max_length=32)


def decrypt(account):
    try:
        return cipher().decrypt(account.encrypted_secret.encode()).decode()
    except Exception:
        raise HTTPException(409, '无法读取公众号密钥，请检查部署密钥或重新填写 AppSecret') from None


@router.get('')
def read(db: Session = Depends(get_db), user: User = Depends(require_roles('admin'))):
    row = db.get(WechatAccount, user.tenant_id)
    if not row:
        return None
    return {'account_id': row.account_id, 'account_name': row.account_name, 'revision': row.revision}


@router.put('', dependencies=[Depends(require_csrf)])
def verify_and_save(payload: AccountWrite, db: Session = Depends(get_db), user: User = Depends(require_roles('admin'))):
    tenant = user.tenant_id
    current = db.get(WechatAccount, tenant)
    if payload.revision != (current.revision if current else ''):
        raise HTTPException(409, CONFLICT)
    secret = payload.secret.get_secret_value().strip() if payload.secret else ''
    if not secret:
        if not current or current.account_id != payload.account_id:
            raise HTTPException(422, '首次连接或更换 AppID 时请填写 AppSecret')
        secret = decrypt(current)
    if not secret.isascii() or not secret.isalnum():
        raise HTTPException(422, '请检查 AppSecret 格式')
    db.commit()
    try:
        wechat.access_token(payload.account_id, secret)
    except wechat.DraftError as exc:
        raise HTTPException(502, str(exc)) from None
    try:
        encrypted = cipher().encrypt(secret.encode()).decode()
    except Exception:
        raise HTTPException(503, '加密配置不可用，未保存公众号密钥') from None
    values = dict(account_id=payload.account_id, account_name=payload.account_name,
                  revision=new_id(), encrypted_secret=encrypted)
    if current:
        result = db.execute(update(WechatAccount).where(
            WechatAccount.tenant_id == tenant, WechatAccount.revision == payload.revision).values(**values))
        if not result.rowcount:
            raise HTTPException(409, CONFLICT)
    else:
        db.add(WechatAccount(tenant_id=tenant, **values))
    record(db, user, 'wechat.connected', tenant, '验证公众号凭据并加密保存')
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, CONFLICT) from None
    return {'account_id': payload.account_id, 'account_name': payload.account_name, 'revision': values['revision']}


@router.delete('/{revision}', dependencies=[Depends(require_csrf)])
def disconnect(revision: str, db: Session = Depends(get_db), user: User = Depends(require_roles('admin'))):
    result = db.execute(delete(WechatAccount).where(
        WechatAccount.tenant_id == user.tenant_id, WechatAccount.revision == revision))
    if not result.rowcount:
        raise HTTPException(409, CONFLICT)
    record(db, user, 'wechat.disconnected', user.tenant_id, '移除工作台保存的公众号凭据')
    db.commit()
    return {'ok': True}
