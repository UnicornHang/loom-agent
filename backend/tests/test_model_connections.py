import json
from unittest.mock import Mock

import pytest
from cryptography.fernet import Fernet

from app.api.v1.routes import model_connections
from app.services import model_gateway as gateway

BASE = '/api/v1/model-connections'
DATA = dict(name='demo', base_url='https://example.com/v1', api_key='secret-key',
            model_name='demo-id', enabled=True, options=dict(input_price=1, output_price=2))


def test_mounted_key(tmp_path, monkeypatch):
    from app.services.model_secrets import cipher
    path = tmp_path / 'model.key'
    monkeypatch.setenv('LOOM_MODEL_KEY_FILE', str(path))
    with pytest.raises(FileNotFoundError):
        cipher()
    key = Fernet.generate_key()
    path.write_bytes(key + b'\n')
    assert cipher().decrypt(Fernet(key).encrypt(b'demo')) == b'demo'


def test_secret_and_revision(store, monkeypatch):
    _, client, headers = store
    key = Fernet(Fernet.generate_key())
    monkeypatch.setattr(model_connections, 'cipher', lambda: key)
    invalid = client.post(BASE, json={**DATA, 'api_key': 'secret-key\nabc'}, headers=headers)
    assert invalid.status_code == 422 and 'secret-key' not in invalid.text
    saved = client.post(BASE, json=DATA, headers=headers).json()
    url = BASE + '/' + saved['id']
    edit = {**DATA, 'revision': saved['revision'], 'api_key': ''}
    assert client.put(url, json={**edit, 'base_url': 'https://other.example/v1'}, headers=headers).status_code == 422
    assert client.put(url, json={**edit, 'enabled': False}, headers=headers).status_code == 200
    assert client.put(url, json=edit, headers=headers).status_code == 409
    assert client.post(url + '/test', json=dict(revision=saved['revision']), headers=headers).status_code == 409


@pytest.mark.parametrize('capability', ['text', 'embedding'])
def test_probe(store, monkeypatch, capability):
    _, client, headers = store
    key = Fernet(Fernet.generate_key())
    monkeypatch.setattr(model_connections, 'cipher', lambda: key)
    probe = Mock(return_value={'text': 'OK', 'embedding': [1, 0], 'usage': {
        'prompt_tokens': 8, 'completion_tokens': 0 if capability == 'embedding' else 2}})
    monkeypatch.setattr(gateway, 'complete' if capability == 'text' else 'embed', probe)
    row = client.post(BASE, json={**DATA, 'options': {'capability': capability}}, headers=headers).json()
    path = BASE + '/' + row['id'] + '/test'
    body = dict(revision=row['revision'])
    assert client.post(path, json=body).status_code == 403
    probe.assert_not_called()
    response = client.post(path, json=body, headers=headers)
    assert response.status_code == 200
    assert response.json()['dimensions'] == (2 if capability == 'embedding' else None)
    probe.assert_called_once()
    assert probe.call_args.args[1] == DATA['api_key']
    probe.side_effect = RuntimeError('secret-key')
    failure = client.post(path, json=body, headers=headers)
    assert failure.status_code == 502 and 'secret-key' not in failure.text
    assert client.get('/api/v1/budget/usage').json() == []


@pytest.mark.parametrize('host,model,extra', [
    ('api.openai.com', 'gpt-5-mini', {'max_completion_tokens': 512}),
    ('api.openai.com', 'gpt-4.1-mini', {'max_completion_tokens': 512, 'temperature': 0.7}),
    ('api.deepseek.com', 'deepseek-flash', {'max_tokens': 512, 'temperature': 0.7, 'thinking': {'type': 'disabled'}}),
    ('demo.cn-beijing.maas.aliyuncs.com', 'qwen-plus', {'max_tokens': 512, 'temperature': 0.7, 'enable_thinking': False}),
    ('example.com', 'test', {'max_tokens': 512, 'temperature': 0.7}),
])
def test_provider_payload(monkeypatch, host, model, extra):
    conn = Mock()
    monkeypatch.setattr(gateway, 'public_addresses', lambda *_: ['1.1.1.1'])
    monkeypatch.setattr(gateway, 'PinnedHTTPS', lambda *_: conn)
    response = conn.getresponse.return_value
    response.status = 200
    response.read.return_value = b'{"choices":[{"message":{"content":"OK"}}]}'
    result = gateway.complete('https://' + host + '/v1', 'test', model, [], 512, 0.7, 30)
    assert result['text'] == 'OK'
    assert conn.request.call_args.args == ('POST', '/v1/chat/completions')
    assert json.loads(conn.request.call_args.kwargs['body']) == {'model': model, 'messages': [], **extra}
    response.status = 401
    with pytest.raises(gateway.ModelCallError, match='401'):
        gateway.complete('https://' + host, 'test', model, [], 512, 0.7, 30)
    assert response.read.call_count == 1


@pytest.mark.parametrize('suffix', [':99999', '/v1/chat/completions', '/embeddings/', '?key=test', '#frag', '/a b'])
def test_endpoint_guard(suffix):
    with pytest.raises(gateway.ModelCallError):
        gateway.endpoint('https://example.com' + suffix)
