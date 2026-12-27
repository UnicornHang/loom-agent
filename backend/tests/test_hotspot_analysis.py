import json

import pytest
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
