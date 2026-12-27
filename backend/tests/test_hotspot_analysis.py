import json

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
        for kind in ('analyst', 'writer'):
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
