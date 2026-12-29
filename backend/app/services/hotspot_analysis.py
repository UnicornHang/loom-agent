"""Structured, user-triggered text analysis. Never send image data or execute tools."""
import json
import re
from app.agents.prompts import system_prompt
from app.services.article_categories import category
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator
from sqlalchemy import select, update

from app.api.v1.routes.agent_configs import Configuration, require_current_connections
from app.models import (AgentConfiguration, BudgetPolicy, Hotspot,
                        ModelConnection, new_id, utcnow)
from app.schemas import TopicChoice, article_version
from app.services import model_gateway
from app.services.audit import record
from app.services.model_budget import reserve, settle
from app.services.model_secrets import cipher

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class Topic(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)
    angle: ShortText
    format: str = Field(min_length=1, max_length=40)


class Report(BaseModel):
    model_config = ConfigDict(extra='forbid')
    category: ShortText
    summary: ShortText
    hook: ShortText
    evidence: ShortText
    audience: ShortText
    structure: ShortText
    value: ShortText
    risk: ShortText
    topics: list[Topic] = Field(min_length=3, max_length=3)

    @model_validator(mode='after')
    def distinct_topics(self):
        if any(len({getattr(t, field).casefold() for t in self.topics}) != 3 for field in ('title', 'angle')):
            raise ValueError('需要三个不同的标题和切入角度')
        return self


class AnalysisFormatError(ValueError):
    """Only fixed, user-facing messages. Never include the provider response."""


def source_quote(value, body):
    if not isinstance(value, str) or not value.strip():
        raise AnalysisFormatError('模型没有提供正文引文')
    quote = value.strip()
    if quote in body and len(quote) <= 80:
        return quote
    if (quote[0], quote[-1]) in [('“', '”'), ('「', '」'), ('"', '"'), ('‘', '’')]:
        quote = quote[1:-1].strip()
    if len(quote) > 80:
        raise AnalysisFormatError('模型引用的原文超过 80 字')
    # Match typography only. Persist the actual contiguous source span, never a paraphrase.
    table = str.maketrans('“”‘’，：！？；（）', '""\'\',:!?;()')
    needle = ''.join(quote.translate(table).split())
    positions = [i for i, ch in enumerate(body) if not ch.isspace()]
    compact = ''.join(body[i] for i in positions).translate(table)
    start = compact.find(needle)
    if needle and start >= 0:
        original = body[positions[start]:positions[start + len(needle) - 1] + 1]
        if len(original) <= 80:
            return original
    raise AnalysisFormatError('模型给出的引文无法在正文中逐字定位')


def parse_report(raw, body):
    if not isinstance(raw, str):
        raise AnalysisFormatError('模型未返回分析文本')
    text = raw.strip().lstrip('\ufeff').strip()
    fence = re.fullmatch(r'```(?:json)?\s*(.*?)\s*```', text, re.I | re.S)
    try:
        value = json.loads(fence[1] if fence else text)
    except (ValueError, RecursionError):
        raise AnalysisFormatError('模型没有返回完整的 JSON，请检查最大输出 Token 设置') from None
    if not isinstance(value, dict):
        raise AnalysisFormatError('分析结果需要一个 JSON 对象')
    if isinstance(value.get('report'), dict):
        value = {**value['report'], 'topics': value.get('topics', value['report'].get('topics'))}
    fields = {'category': '内容类型', 'summary': '摘要', 'hook': '核心看点', 'audience': '目标读者',
              'structure': '内容结构', 'value': '选题价值', 'risk': '风险与核验'}
    report = {key: value.get(key) for key in fields}
    for key in fields:
        part = report[key]
        if isinstance(part, list) and all(isinstance(v, str) for v in part):
            report[key] = '；'.join(v.strip() for v in part if v.strip())
    report['evidence'] = source_quote(value.get('evidence'), body)
    topics = value.get('topics')
    if not isinstance(topics, list) or len(topics) != 3:
        raise AnalysisFormatError('模型未返回恰好三个选题')
    report['topics'] = [{k: t.get(k) for k in Topic.model_fields} if isinstance(t, dict) else t for t in topics]
    try:
        return Report.model_validate(report)
    except ValidationError as exc:
        loc = exc.errors(include_input=False)[0]['loc']
        if not loc:
            raise AnalysisFormatError('模型返回了重复的选题标题或切入角度') from None
        if loc[0] == 'topics':
            raise AnalysisFormatError(f'第 {loc[1]+1} 个选题的标题、切入点或形式缺失或超长') from None
        raise AnalysisFormatError(f'分析字段「{fields.get(loc[0], "引文")}」缺失、类型错误或超长') from None


def article_category(item):
    return category(item.source_kind, item.title, item.tags or [], item.source_url, item.industry)


def local_topics(item):
    """Editorial scaffolds only. Never label these as inferred model output."""
    if article_category(item) == '家庭争议':
        return [
            {'format': '争点梳理', 'title': '这场家庭争执，分歧究竟出在哪里？',
             'angle': '从一件具体的事切入，梳理各方明确说过的诉求，标出缺失信息，避免替未发声的人表态。'},
            {'format': '边界讨论', 'title': '一家人之间，哪些责任需要先说清？',
             'angle': '结合文中真实的时间、金钱或照料投入，讨论责任分配与个人边界，避免给家庭成员贴标签。'},
            {'format': '选择分析', 'title': '面对同样的分歧，还能有哪些选择？',
             'angle': '讨论不同做法的代价和适用前提，区分建议与真实结局。若存在伤害风险，优先考虑安全。'},
        ]
    subject = item.title.strip()[:76]
    return [
        {'format': '事件梳理', 'title': f'读懂「{subject}」的来龙去脉',
         'angle': '从已确认的事实写起，按时间顺序梳理关键节点，单列仍待核实的信息。'},
        {'format': '影响解读', 'title': f'「{subject}」会影响谁？',
         'angle': '选取一个与读者相关的日常场景，对比变化前后，区分已经发生的影响与推测。'},
        {'format': '问答清单', 'title': f'关于「{subject}」，读者最想问的三个问题',
         'angle': '围绕发生了什么、依据是什么、后续值得关注什么组织问答，用原文能支持的事实作答。'},
    ]


def selected_topic(item: Hotspot, choice: TopicChoice):
    if item.content_type != 'article' or not item.body or choice.source_version != article_version(item.title, item.body):
        raise HTTPException(409, '原文已变更，请重新打开详情选择方向。')
    if not choice.analysis_id:
        return {**local_topics(item)[choice.index], 'origin': 'template'}
    saved = item.analysis or {}
    if (saved.get('id') != choice.analysis_id or saved.get('source_version') != choice.source_version
            or saved.get('status') != 'ready'):
        raise HTTPException(409, '该选题不属于当前文章的有效分析，请重新选择。')
    return {**saved['report']['topics'][choice.index], 'origin': 'analyst', 'analysis_id': saved['id']}


def analyst(db, tenant_id):
    row = db.scalar(select(AgentConfiguration).where(
        AgentConfiguration.tenant_id == tenant_id, AgentConfiguration.agent_type == 'analyst',
        AgentConfiguration.status == 'published'))
    if not row:
        raise HTTPException(409, '请管理员在「Agent 配置」中添加文本模型、设置预算，再到「Agent 管理 → 热点分析」保存并发布。')
    config = Configuration.model_validate(row.configuration)
    if config.allowed_tools or not config.primary_model_id:
        raise HTTPException(409, '热点分析需要已发布的纯文本模型配置。')
    connections = [db.get(ModelConnection, key) for key in (config.primary_model_id, config.fallback_model_id) if key]
    if any(not c or c.tenant_id != tenant_id or not c.enabled or (c.options or {}).get('capability', 'text') != 'text'
           for c in connections):
        raise HTTPException(409, '热点分析的文本模型不可用，请联系管理员。')
    require_current_connections(db, row, connections)
    policy = db.get(BudgetPolicy, tenant_id)
    if not policy or policy.daily_limit_micros <= 0:
        raise HTTPException(409, '请管理员设置每日 AI 预算。')
    return row, config, connections[0]


def analysis_state(db, item):
    if item.content_type != 'article' or not (item.body or '').strip():
        raise HTTPException(422, '需要图文正文才能分析，请先补充有权使用的正文。')
    version = article_version(item.title, item.body)
    saved = item.analysis or {}
    state = {'source_version': version, 'status': 'idle', 'topics': local_topics(item),
             'report': None, 'analysis_id': None, 'blocked_reason': None}
    if saved.get('source_version') == version:
        if saved['status'] == 'ready':
            report = saved['report']
            return {**state, 'status': 'ready', 'analysis_id': saved['id'], 'agent_version': saved['agent_version'],
                    'analyzed_at': saved['analyzed_at'], 'topics': report['topics'],
                    'report': {k: v for k, v in report.items() if k != 'topics'}}
        if saved['status'] == 'running' and utcnow().timestamp() - saved['started'] < 300:
            return {**state, 'status': 'running'}
    try:
        row, _, _ = analyst(db, item.tenant_id)
        state['agent_version'] = row.version
    except HTTPException as error:
        state['blocked_reason'] = error.detail
    return state


def messages_for(item, config):
    return [{'role': 'system', 'content': system_prompt('analyst', config.model_dump(), article_category(item))},
            {'role': 'user', 'content': json.dumps({'title': item.title, 'body': item.body}, ensure_ascii=False)}]


def analyze(db, item, user, version):
    state = analysis_state(db, item)
    if state['source_version'] != version:
        raise HTTPException(409, '原文已更新，请重新打开详情确认。')
    if state['status'] != 'idle':
        return state
    if state['blocked_reason']:
        raise HTTPException(409, state['blocked_reason'])
    row, config, model = analyst(db, user.tenant_id)
    messages = messages_for(item, config)
    try:
        key = cipher().decrypt(model.encrypted_key.encode()).decode()
    except Exception:
        raise HTTPException(409, '模型密钥不可用，请管理员检查连接。') from None
    reservation = reserve(db, user.tenant_id, model, messages, config.max_tokens, config.budget or None)
    pending = {'id': new_id(), 'source_version': version, 'status': 'running', 'agent_version': row.version,
               'started': utcnow().timestamp()}
    # Claim this version before committing a potentially billable call, including on SQLite.
    old_id = (item.analysis or {}).get('id')
    claim = db.execute(update(Hotspot).where(Hotspot.id == item.id,
        Hotspot.analysis['id'].as_string() == old_id).values(analysis=pending).execution_options(synchronize_session=False))
    if not claim.rowcount:
        db.rollback()
        raise HTTPException(409, '分析状态已变化，请重新查看。')
    record(db, user, 'hotspot.analysis_started', item.id, f'热点分析 v{row.version}')
    body = item.body
    db.commit()

    error = None
    try:
        result = model_gateway.complete(model.base_url, key, model.model_name, messages,
                                        config.max_tokens, config.temperature, config.timeout_seconds)
    except Exception:
        reservation.status = 'uncertain'
        error = '模型请求未完成，已保留本次额度。请核对用量后再试。'
    else:
        settle(reservation, result.get('usage'), model.options)
        try:
            report = parse_report(result.get('text'), body)
        except AnalysisFormatError as exc:
            error = f'{exc}。本次用量已记录，未自动重试。'

    db.refresh(item, with_for_update=True)
    if (item.analysis or {}).get('id') != pending['id'] or article_version(item.title, item.body) != version:
        db.commit()
        raise HTTPException(409, '分析期间原文或任务已变化，请重新打开详情。')
    if error:
        item.analysis = {**pending, 'status': 'failed'}
        record(db, user, 'hotspot.analysis_failed', item.id, error)
        db.commit()
        raise HTTPException(502, error)
    item.analysis = {**pending, 'status': 'ready', 'report': report.model_dump(), 'analyzed_at': utcnow().isoformat()}
    record(db, user, 'hotspot.analysis_completed', item.id, '已生成并验证三个图文选题。')
    db.commit()
    return analysis_state(db, item)
