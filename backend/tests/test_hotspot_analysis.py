import json
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException
from cryptography.fernet import Fernet
from sqlalchemy import select

from app.api.v1.routes.agent_configs import Configuration, fingerprint
from app.models import (AgentConfiguration, AgentRun, BudgetPolicy, ConfigurationTest, Hotspot,
                        ModelConnection, UsageReservation, User)
from app.services import hotspot_analysis as analysis


BODY = '不同耳机的佩戴体验因人而异。通勤环境下，需要关注降噪表现和长时间佩戴的舒适程度。'
REPORT = {
    'category': '选购指南', 'summary': '通勤耳机的取舍', 'hook': '舒适与降噪', 'evidence': '不同耳机的佩戴体验因人而异。',
    'audience': '通勤族', 'structure': '场景、对比、结论', 'value': '适合结合实测', 'risk': '避免夸大效果',
    'topics': [{'title': f'耳机选购方向{i}', 'angle': f'场景{i}', 'format': '清单'} for i in range(3)],
}


@pytest.fixture
def article(store):
    sessions, client, _ = store
    with sessions() as db:
        item = Hotspot(title='通勤耳机怎么选', source_kind='ithome_daily', content_type='article',
                       tenant_id='demo', body=BODY, image_urls=['https://img.ithome.com/example.png'])
        db.add(item)
        db.commit()
        key = item.id
    url = '/api/v1/hotspots/' + key
    return key, url + '/analysis', client.get(url).json()['source_version']


@pytest.fixture
def configured(store, monkeypatch):
    sessions, _, _ = store
    encryption = Fernet(Fernet.generate_key())
    monkeypatch.setattr(analysis, 'cipher', lambda: encryption)
    with sessions() as db:
        model = ModelConnection(tenant_id='demo', name='text', base_url='https://example.com/v1',
                                model_name='test', enabled=True, encrypted_key=encryption.encrypt(b'key').decode(),
                                options={'input_price': 1, 'output_price': 2, 'currency': 'CNY'})
        db.add_all([model, BudgetPolicy(tenant_id='demo', daily_limit_micros=50_000_000)])
        db.flush()
        config = Configuration(primary_model_id=model.id, prompt='角色 {{role}}', variables={'role': '分析'},
                               skills=[{'name': 'test', 'version': '1', 'content': '查证依据'}], budget=1).model_dump()
        for kind in ('analyst', 'writer', 'reviewer'):
            agent = AgentConfiguration(tenant_id='demo', agent_type=kind, version=2, configuration=config,
                                       status='published')
            db.add(agent)
            db.flush()
            db.add(ConfigurationTest(configuration_id=agent.id, succeeded=True,
                                     fingerprint=fingerprint(config, [model]), summary='fixture'))
        db.commit()
    calls = []

    def complete(*args):
        calls.append(args)
        return {'text': json.dumps(REPORT, ensure_ascii=False), 'usage': {'prompt_tokens': 12, 'completion_tokens': 5}}

    monkeypatch.setattr(analysis.model_gateway, 'complete', complete)
    return calls


def test_write_from_article_requires_consent_current_source_and_config(store, article):
    from app.models import Workflow
    sessions, client, csrf = store
    key, _, version = article
    url = f'/api/v1/hotspots/{key}/wechat'
    headers = {**csrf, 'Idempotency-Key': 'article-draft'}
    payload = dict(source_version=version, rights_confirmed=True, billing_confirmed=True,
                   brief={'mode': 'rewrite', 'category': '科技数码'})
    for field in ('rights_confirmed', 'billing_confirmed'):
        assert client.post(url, headers=headers, json={**payload, field: False}).status_code == 422
    assert client.post(url, headers=headers, json={**payload, 'source_version': 'f' * 64}).status_code == 409
    assert client.post(url, headers=headers, json=payload).status_code == 409
    with sessions() as db:
        assert not db.scalar(select(Workflow))
        db.get(Hotspot, key).tenant_id = 'other'
        db.commit()
    assert client.post(url, headers=headers, json=payload).status_code == 404


@pytest.mark.parametrize('mode', ['rewrite', 'structure'])
def test_write_from_article_submits_once(store, article, configured, mode):
    sessions, client, csrf = store
    key, _, version = article
    with sessions() as db:
        db.get(Hotspot, key).published_at = datetime(2025, 7, 1, 16, tzinfo=timezone.utc)
        db.commit()
    url = f'/api/v1/hotspots/{key}/wechat'
    headers = {**csrf, 'Idempotency-Key': 'article-draft'}
    brief = dict(mode=mode, category='亲子教育', angle='家长挑选耳机的注意事项')
    payload = dict(source_version=version, rights_confirmed=True, billing_confirmed=True, brief=brief)
    result = client.post(url, headers=headers, json=payload)
    assert result.status_code == 202, result.text
    workflow = result.json()
    assert workflow['hotspot_id'] == key and workflow['current_step'] == 'drafting'
    assert client.post(url, headers=headers, json=payload).json()['id'] == workflow['id']
    changed = {**payload, 'brief': {**brief, 'angle': '新的方向'}}
    assert client.post(url, headers=headers, json=changed).status_code == 409
    with sessions() as db:
        run, = db.scalars(select(AgentRun)).all()
        assert run.snapshot['material'] == BODY and run.snapshot['edit_request']['wechat'] == brief
        assert run.snapshot['source_title'] == '通勤耳机怎么选' and run.snapshot['product'] is None
        assert run.snapshot['publication_date'] == '2025-07-02'
        assert configured == []


def test_local_templates_are_free_and_checked_on_workflow_creation(store, article):
    sessions, client, csrf = store
    key, url, version = article
    data = client.get(url).json()
    assert data['blocked_reason'] and not data['report'] and len(data['topics']) == 3
    assert client.post(url, headers=csrf, json={'rights_confirmed': True, 'source_version': version}).status_code == 409
    payload = {'hotspot_id': key, 'topic': {'index': 2, 'source_version': version}}
    created = client.post('/api/v1/workflows', headers=csrf, json=payload)
    assert created.status_code == 201
    ws = client.get('/api/v1/workflows/' + created.json()['id'] + '/workspace').json()
    assert ws['topic'] == {**data['topics'][2], 'origin': 'template'}
    assert ws['material'] == BODY and not ws['rights_confirmed']
    for change in [{'index': 3}, {'angle': '自定义注入'}, {'source_version': 'a' * 64}, {'analysis_id': 'b' * 32}]:
        invalid = {**payload, 'topic': {**payload['topic'], **change}}
        assert client.post('/api/v1/workflows', headers=csrf, json=invalid).status_code in (409, 422)
    with sessions() as db:
        assert not db.scalar(select(UsageReservation))


def test_analysis_consent_cache_and_selected_topic_reach_writer(store, article, configured):
    sessions, client, csrf = store
    key, url, version = article
    payload = {'source_version': version, 'rights_confirmed': True}
    assert client.get(url).json()['status'] == 'idle' and configured == []
    assert client.post(url, json=payload).status_code == 403
    assert client.post(url, headers=csrf, json={**payload, 'rights_confirmed': False}).status_code == 422
    assert client.post(url, headers=csrf, json={**payload, 'source_version': 'a' * 64}).status_code == 409
    result = client.post(url, headers=csrf, json=payload).json()
    assert result['status'] == 'ready' and result['agent_version'] == 2
    assert result['report']['evidence'] in BODY and result['topics'] == REPORT['topics']
    assert client.post(url, headers=csrf, json=payload).json() == client.get(url).json() == result
    assert len(configured) == 1
    system, source = configured[0][3]
    assert '角色 分析' in system['content'] and '查证依据' in system['content']
    assert json.loads(source['content']) == {'title': '通勤耳机怎么选', 'body': BODY}
    topic = {'index': 1, 'analysis_id': result['analysis_id'], 'source_version': version}
    request = {'hotspot_id': key, 'topic': topic}
    workflow = client.post('/api/v1/workflows', headers=csrf, json=request).json()
    base = '/api/v1/workflows/' + workflow['id']
    with sessions() as db:
        bill, = db.scalars(select(UsageReservation)).all()
        assert bill.status == 'settled' and bill.amount_micros == 22
        db.get(Hotspot, key).body = '新的正文'
        db.commit()
    assert client.get(url).json()['status'] == 'idle'
    assert client.post('/api/v1/workflows', headers=csrf, json=request).status_code == 409
    ws = client.get(base + '/workspace').json()
    assert ws['topic']['title'] == REPORT['topics'][1]['title'] and ws['material'] == BODY
    assert client.put(base + '/material', headers=csrf, json={'revision': 0, 'material': BODY, 'rights_confirmed': True}).is_success
    assert client.put(base + '/product', headers=csrf, json={'revision': 1, 'product_id': None}).is_success
    queued = client.post(base + '/agent-runs', headers={**csrf, 'Idempotency-Key': 'draft-topic-1'}, json={'revision': 2})
    assert queued.status_code == 202
    with sessions() as db:
        assert db.get(AgentRun, queued.json()['id']).snapshot['topic'] == ws['topic']


@pytest.mark.parametrize('bad', ['missing', 'duplicate', 'invented', 'timeout'])
def test_bad_reports_never_become_topics(store, article, configured, monkeypatch, bad):
    sessions, client, csrf = store
    _, url, version = article

    def invalid(*_):
        if bad == 'timeout':
            raise TimeoutError('private connection details')
        report = {'missing': {}, 'duplicate': {**REPORT, 'topics': [REPORT['topics'][0]] * 3},
                  'invented': {**REPORT, 'evidence': '原文没有的句子'}}[bad]
        return {'text': json.dumps(report), 'usage': None}

    monkeypatch.setattr(analysis.model_gateway, 'complete', invalid)
    response = client.post(url, headers=csrf, json={'source_version': version, 'rights_confirmed': True})
    assert response.status_code == 502 and 'private' not in response.text
    assert not client.get(url).json()['report']
    with sessions() as db:
        bill = db.scalar(select(UsageReservation))
        assert bill.status == ('uncertain' if bad == 'timeout' else 'estimated')


def test_permissions_budget_and_inflight_guard(store, article, configured):
    sessions, client, csrf = store
    key, url, version = article
    payload = {'source_version': version, 'rights_confirmed': True}
    with sessions() as db:
        other = Hotspot(tenant_id='other', title='不可见', body=BODY, content_type='article')
        db.add(other)
        db.get(BudgetPolicy, 'demo').daily_limit_micros = 1
        db.commit()
        foreign = '/api/v1/hotspots/' + other.id + '/analysis'
    assert client.get(foreign).status_code == 404
    assert client.post(foreign, headers=csrf, json=payload).status_code == 404
    assert client.post(url, headers=csrf, json=payload).status_code == 409
    with sessions() as db:
        db.get(Hotspot, key).analysis = {'status': 'running', 'source_version': version, 'started': analysis.utcnow().timestamp()}
        db.commit()
    assert client.post(url, headers=csrf, json=payload).json()['status'] == 'running'
    with sessions() as db:
        db.scalar(select(User)).role = 'viewer'
        db.commit()
    assert client.get(url).status_code == 403
    assert client.post(url, headers=csrf, json=payload).status_code == 403
    assert configured == []


def test_direct_publish_without_trial(store, configured):
    sessions, client, headers = store
    path = '/api/v1/agent-configs/analyst'
    original = client.get(path).json()[0]
    config = {**original['configuration'], 'budget': 0}
    body = dict(base_version=original['version'], configuration=config,
                publish=True, expected_active_id=original['id'])
    invalid = {**body, 'configuration': {**config, 'prompt': ''}}
    assert client.post(path, json=invalid, headers=headers).status_code == 422
    assert len(client.get(path).json()) == 1
    response = client.post(path, json=body, headers=headers)
    assert response.status_code == 201
    published = response.json()
    assert published['status'] == 'published'
    assert client.get(path + '/' + published['id'] + '/tests').json() == []
    assert client.get('/api/v1/budget/usage').json() == []
    assert client.post(path, json={**body, 'base_version': published['version']}, headers=headers).status_code == 409
    assert len(client.get(path).json()) == 2
    with sessions() as db:
        row, active, model = analysis.analyst(db, 'demo')
        assert row.id == published['id'] and active.budget == 0
        model.model_name = 'changed'
        db.commit()
        with pytest.raises(HTTPException, match='重新发布'):
            analysis.analyst(db, 'demo')
    assert client.post(path + '/' + original['id'] + '/publish',
                       json={'expected_active_id': published['id']}, headers=headers).status_code == 200


def test_trial_is_optional_and_daily_limit_still_applies(store, configured, monkeypatch):
    from app.api.v1.routes import agent_configs
    sessions, client, headers = store
    monkeypatch.setattr(agent_configs, 'cipher', analysis.cipher)
    path = '/api/v1/agent-configs/analyst'
    original = client.get(path).json()[0]
    payload = dict(base_version=original['version'], configuration={**original['configuration'], 'budget': 0},
                   publish=True, expected_active_id=original['id'])
    response = client.post(path, json=payload, headers=headers)
    assert response.status_code == 201 and not configured
    test_path = path + '/' + response.json()['id'] + '/test'
    data = {'sample': '示例正文', 'industry': '3C'}
    result = client.post(test_path, json=data, headers=headers)
    assert result.status_code == 200 and json.loads(result.json()['outputs'][0]['text']) == REPORT
    assert configured[0][3][1]['content'] == '示例正文'
    assert 'topics' in configured[0][3][0]['content']
    with sessions() as db:
        db.get(BudgetPolicy, 'demo').daily_limit_micros = 1
        db.commit()
    blocked = client.post(test_path, json=data, headers=headers)
    assert blocked.status_code == 409 and '每日' in blocked.text and len(configured) == 1


@pytest.mark.parametrize('interrupt_save', [False, True])
def test_quick_article_to_download(store, article, configured, monkeypatch, interrupt_save):
    from langgraph.checkpoint.memory import InMemorySaver
    from app.agents import runtime
    from app.models import OutboxTask
    sessions, client, headers = store
    created = client.post('/api/v1/workflows', json={'hotspot_id': article[0]}, headers=headers)
    base = '/api/v1/workflows/' + created.json()['id']
    assert client.get(base + '/workspace').json()['content_type'] == 'article'
    request_headers = {**headers, 'Idempotency-Key': 'quick-first-article'}
    data = {'revision': 0, 'operation': 'quick'}
    assert client.post(base + '/agent-runs', json=data, headers=request_headers).status_code == 422
    data['source'] = {'revision': 0, 'material': BODY, 'rights_confirmed': True}
    response = client.post(base + '/agent-runs', json=data, headers=request_headers)
    assert response.status_code == 202, response.text
    run_id = response.json()['id']
    assert client.post(base + '/agent-runs', json=data, headers=request_headers).json()['id'] == run_id
    with sessions() as db:
        assert db.scalar(select(OutboxTask)).run_id == run_id
    calls = []
    def complete(*args):
        calls.append(args)
        return {'text': '通勤选耳机，先看看自己的日常路线\n\n选择耳机可以先想一想自己的通勤路线，步行和地铁的需求不同。\n试戴后再做决定。',
                'usage': {'prompt_tokens': 80, 'completion_tokens': 60}}
    monkeypatch.setattr(runtime, 'cipher', analysis.cipher)
    monkeypatch.setattr(runtime.model_gateway, 'complete', complete)
    saver = InMemorySaver()
    if interrupt_save:
        from sqlalchemy import event
        from app.models import ArtifactVersion
        def fail_save(*args):
            raise RuntimeError('simulated write failure')
        event.listen(ArtifactVersion, 'before_insert', fail_save)
        try:
            runtime.execute(run_id, sessions, saver)
        finally:
            event.remove(ArtifactVersion, 'before_insert', fail_save)
        assert client.get(base + '/agent-runs').json()[0]['status'] == 'failed'
        assert client.get(base + '/artifacts').json() == []
        runtime.execute(run_id, sessions, saver, recover_draft=True)
    else:
        runtime.execute(run_id, sessions, saver)
    runtime.execute(run_id, sessions, saver, recover_draft=True)
    status = client.get(base + '/agent-runs').json()[0]
    assert status['status'] == 'completed', status
    assert len(calls) == 1 and '快速成稿' in calls[0][3][0]['content']
    assert json.loads(calls[0][3][1]['content']) == {'material': BODY, 'product': None}
    drafts = client.get(base + '/artifacts').json()
    assert len(drafts) == 1 and len(drafts[0]['units']) == 2
    assert not any(u['image_description'] for u in drafts[0]['units'])
    revision = client.get(base + '/workspace').json()['revision']
    assert client.post(base + '/finalize', headers=headers, json={'revision': revision, 'artifact_id': drafts[0]['id']}).status_code == 200
    saved = client.get('/api/v1/contents').json()[0]
    assert saved['id'] == drafts[0]['id'] and saved['status'] == 'saved'
    download = client.get('/api/v1/contents/' + saved['id'] + '/download')
    assert download.status_code == 200 and '试戴后再做决定' in download.text
    assert client.get('/api/v1/budget/usage').json()[0]['status'] == 'settled'


@pytest.mark.parametrize('mode,category,guide', [('rewrite', '综合新闻', '保留消息归属'), ('structure', '家庭情感', '不虚构对白')])
def test_wechat_writing(store, article, configured, monkeypatch, mode, category, guide):
    from langgraph.checkpoint.memory import InMemorySaver
    from app.agents import runtime

    sessions, client, headers = store
    brief = {'mode': mode, 'category': category, 'angle': '给每天接送孩子的家长'}
    if mode == 'rewrite':
        result = client.post('/api/v1/workflows', json={'hotspot_id': article[0]}, headers=headers)
        payload = {'operation': 'quick', 'wechat': brief, 'revision': 0,
                   'source': {'revision': 0, 'material': BODY, 'rights_confirmed': True}}
    else:
        entry = {'content_type': 'article', 'title': '家庭日常', 'wechat': brief, 'material': BODY, 'rights_confirmed': True}
        result = client.post('/api/v1/workflow-entry', json=entry, headers={**headers, 'Idempotency-Key': 'wechat-entry'})
        assert result.json()['current_step'] == 'drafting'
        payload = {'operation': 'quick', 'wechat': brief, 'revision': 1}
    base = '/api/v1/workflows/' + result.json()['id']
    url = base + '/agent-runs'
    headers = {**headers, 'Idempotency-Key': 'wechat-first'}
    invalid = {**payload, 'wechat': {**brief, 'mode': 'invalid'}}
    assert client.post(url, json=invalid, headers=headers).status_code == 422
    job = client.post(url, json=payload, headers=headers)
    assert job.status_code == 202, job.text
    assert client.get(base + '/workspace').json()['wechat'] == brief
    changed = {**payload, 'wechat': {**brief, 'category': '其他'}}
    assert client.post(url, json=changed, headers=headers).status_code == 409
    calls = []

    def complete(*args):
        calls.append(args[3])
        return {'text': '通勤中的选择\n早晚接送时怎样兼顾环境声音和佩戴舒适度？\n可以先从自己的通勤路线想起。',
                'usage': {'prompt_tokens': 120, 'completion_tokens': 60}}

    monkeypatch.setattr(runtime, 'cipher', analysis.cipher)
    monkeypatch.setattr(runtime.model_gateway, 'complete', complete)
    runtime.execute(job.json()['id'], sessions, InMemorySaver())
    assert len(calls) == 1
    system = calls[0][0]['content']
    assert guide in system and ('事实改写' if mode == 'rewrite' else '结构仿写') in system
    inputs = json.loads(calls[0][1]['content'])
    assert inputs['angle'] == brief['angle'] and inputs['material'] == BODY and inputs['product'] is None
    assert client.get(base + '/artifacts').json()[0]['status'] == 'draft'
    assert client.get('/api/v1/contents').json() == []


def test_report_format_variations_keep_verbatim_evidence():
    body = '连接设备，先确认\n设备兼容性。'
    raw = {**REPORT, 'evidence': '“连接设备, 先确认设备兼容性。”',
           'audience': ['通勤读者', '数码爱好者'], 'extra': 'ignore'}
    report = analysis.parse_report('```json\n' + json.dumps(raw) + '\n```', body)
    assert report.evidence == body and report.audience == '通勤读者；数码爱好者'
    assert 'extra' not in report.model_dump()
    with pytest.raises(analysis.AnalysisFormatError, match='正文中逐字定位'):
        analysis.parse_report(json.dumps({**raw, 'evidence': '原文不存在的观点'}), body)
    with pytest.raises(analysis.AnalysisFormatError, match='重复'):
        analysis.parse_report(json.dumps({**raw, 'topics': [REPORT['topics'][0]] * 3}), body)
    with pytest.raises(analysis.AnalysisFormatError, match='摘要'):
        analysis.parse_report(json.dumps({**raw, 'summary': ''}), body)


def test_family_topic_to_wechat_review_and_edit(store, configured, monkeypatch):
    from langgraph.checkpoint.memory import InMemorySaver
    from app.agents import runtime

    sessions, client, csrf = store
    body = '据女方自述，夫妻二人工作时间不同，最近因为接送孩子和照顾老人产生了分歧。'
    with sessions() as db:
        item = Hotspot(title='孩子谁来接？夫妻产生分歧', source_kind='cnwomen_home', content_type='article',
                       tenant_id='demo', body=body, published_at=datetime(2026, 3, 1, 18, tzinfo=timezone.utc))
        db.add(item)
        db.commit()
        key = item.id
    url = '/api/v1/hotspots/' + key
    assert client.get(url).json()['category'] == '家庭争议'
    data = client.get(url + '/analysis').json()
    assert data['topics'][1]['format'] == '边界讨论'
    brief = {'mode': 'rewrite', 'category': '家庭争议', 'angle': '讨论照护分工'}
    result = client.post('/api/v1/workflows', headers=csrf, json={'hotspot_id': key, 'wechat': brief,
        'topic': {'index': 1, 'source_version': data['source_version']}})
    base = '/api/v1/workflows/' + result.json()['id']
    ws = client.get(base + '/workspace').json()
    assert ws['wechat'] == brief and ws['topic']['angle'] == data['topics'][1]['angle']
    assert not ws['rights_confirmed'] and not configured
    assert client.put(base + '/material', headers=csrf, json={
        'revision': 0, 'material': body, 'rights_confirmed': True}).is_success
    assert client.get(base + '/workspace').json()['step'] == 'drafting'
    calls = []
    monkeypatch.setattr(runtime, 'cipher', analysis.cipher)

    def run(key, request, *responses):
        outputs = iter(responses)

        def complete(*args):
            calls.append((args[3][0]['content'], json.loads(args[3][1]['content'])))
            return {'text': next(outputs), 'usage': {'prompt_tokens': 40, 'completion_tokens': 30}}

        monkeypatch.setattr(runtime.model_gateway, 'complete', complete)
        job = client.post(base + '/agent-runs', headers={**csrf, 'Idempotency-Key': key},
                          json={'revision': client.get(base + '/workspace').json()['revision'], **request})
        assert job.status_code == 202, job.text
        assert job.json()['operation'] == request.get('operation', 'draft')
        runtime.execute(job.json()['id'], sessions, InMemorySaver())
        assert client.get(base + '/agent-runs').json()[0]['status'] == 'completed'
        return client.get(base + '/artifacts').json()[0]

    article = run('family-draft', {'operation': 'quick', 'wechat': brief},
                  '丈夫拒绝接孩子\n据女方自述，如何安排接送和照护，让这对夫妻遇到了难题。')
    assert len(calls) == 1 and '不煽动' in calls[0][0] and calls[0][1]['topic']['format'] == '边界讨论'
    finding = dict(unit_id='@title', excerpt='拒绝', reason='单方说法不足以支持', suggestion='改为疑问句')
    reviewed = run('family-review', {'operation': 'review', 'artifact_id': article['id']},
                   json.dumps(dict(passed=False, findings=[finding])))
    assert reviewed['findings'] == [finding] and '@title' in calls[1][0]
    assert 'product' not in calls[1][1] and calls[1][1]['artifact']['title'] == article['title']
    unit = {**article['units'][0], 'text': '女方说，接送孩子和照顾老人都需要时间，分工成了难题。'}
    edited = run('family-edit', {'artifact_id': article['id'], 'unit_id': unit['id'], 'instruction': '精简'},
                 json.dumps({'drafts': [dict(title=article['title'], style='公众号', units=[unit])]}),
                 json.dumps({'valid': True, 'issues': []}))
    assert edited['units'][0]['text'] == unit['text'] and edited['review_status'] == '未审核'
    assert '800–1200' not in calls[2][0] and '局部修改' in calls[2][0]
    assert len(calls) == 4
    for _, inputs in calls:
        assert inputs['category'] == '家庭争议' and inputs['material'] == body
        assert inputs['publication_date'] == '2026-03-02'
