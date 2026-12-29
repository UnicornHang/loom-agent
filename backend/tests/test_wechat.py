import base64
import json
from io import BytesIO

import pytest
from PIL import Image
from sqlalchemy import select

from cryptography.fernet import Fernet
from app.api.v1.routes import workflow_assets, wechat_account
from app.models import User, WechatAccount, WechatDraft
from app.services import wechat


def picture():
    buf = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(buf, 'PNG')
    return buf.getvalue()


@pytest.fixture
def saved(store, monkeypatch, request):
    sessions, client, headers = store
    keyring = Fernet(Fernet.generate_key())
    monkeypatch.setattr(wechat_account, 'cipher', lambda: keyring)
    with sessions() as db:
        db.add(WechatAccount(tenant_id='demo', account_id='test-app', account_name='测试号',
                             encrypted_secret=keyring.encrypt(b'hidden-secret').decode()))
        db.commit()
    material = '社区图书馆更新了周末的开放时间，读者可以在馆内查阅纸质图书和报刊。'
    entry = {'content_type': 'article', 'wechat': {'category': '社会民生', 'mode': 'rewrite'},
             'title': '周末去哪儿', 'source_url': 'https://example.com/info',
             'material': material, 'rights_confirmed': True}
    workflow = client.post('/api/v1/workflow-entry', json=entry, headers={**headers, 'Idempotency-Key': 'saved-test'})
    base = '/api/v1/workflows/' + workflow.json()['id']
    draft = client.post(base + '/artifacts', headers=headers, json={
        'revision': 1, 'title': '周末开放 3 小时', 'units': [{'id': 'p1', 'text': material},
                                                     {'id': 'p2', 'text': '阅读 <script> &\n下一行'}]})
    revision = 2
    if getattr(request, 'param', False):
        class Storage:
            def create_bucket(self, **kwargs):
                pass

            def put_object(self, **kwargs):
                self.image = kwargs['Body']

            def get_object(self, **kwargs):
                return {'Body': BytesIO(self.image)}

        storage = Storage()
        monkeypatch.setattr(workflow_assets, 'storage', lambda: storage)
        upload = base + '/artifacts/' + draft.json()['id'] + '/units/p1/image?revision=2'
        attached = client.post(upload, content=picture(), headers=headers).json()
        units = attached['units']
        image = units[0]['image_asset_id']
        edit = {'title': attached['title'], 'revision': 3, 'units': units}
        units[0]['image_asset_id'] = 'unrelated-asset'
        assert client.post(base + '/artifacts', json=edit, headers=headers).status_code == 422
        units[0]['image_asset_id'] = image
        units[1]['text'] += '（修改）'
        draft = client.post(base + '/artifacts', json=edit, headers=headers)
        assert draft.json()['units'][0]['image_asset_id'] == image
        revision = 4
    key = draft.json()['id']
    url = '/api/v1/contents/' + key + '/wechat'
    assert client.get(url).status_code == 404
    assert client.post(base + '/finalize', headers=headers, json={'revision': revision, 'artifact_id': key}).is_success
    payload = {'account_id': 'test-app', 'title': draft.json()['title'], 'source_url': entry['source_url'],
               'confirmed': True, 'cover_base64': base64.b64encode(picture()).decode()}
    return url, payload, key


def test_draft_permissions_and_validation(store, saved, monkeypatch):
    sessions, client, headers = store
    url, payload, _ = saved
    monkeypatch.setattr(wechat, 'send_draft', lambda *args: pytest.fail('unexpected delivery'))
    assert client.post(url, json=payload).status_code == 403
    for bad in [{'confirmed': False}, {'cover_base64': 'junk'}, {'source_url': 'javascript:alert(1)'},
                {'cover_base64': '', 'cover_asset_id': 'someone-else'}]:
        assert client.post(url, headers=headers, json={**payload, **bad}).status_code == 422
    with sessions() as db:
        db.get(WechatAccount, 'demo').tenant_id = 'another'
        db.commit()
    assert not client.get(url).json()['account_id']
    assert client.post(url, headers=headers, json=payload).status_code == 409
    with sessions() as db:
        db.scalar(select(User)).role = 'creator'
        db.commit()
    assert client.post(url, headers=headers, json=payload).status_code == 403


@pytest.mark.parametrize('saved', [True], indirect=True)
def test_draft_api_with_inline_image(store, saved, monkeypatch):
    sessions, client, headers = store
    url, payload, key = saved
    preview = client.get(url).json()
    assert preview['new_numbers'] == ['3'] and preview['repeated_paragraphs'] == [1]
    assert 'hidden-secret' not in str(preview)
    calls = []
    responses = iter([{'access_token': 'mock-token'}, {'url': 'https://mmbiz.qpic.cn/a?a=1&b=2'},
                      {'media_id': 'cover'}, {'media_id': 'receipt'}])

    class Connection:
        def __init__(self, host, timeout):
            assert host == 'api.weixin.qq.com'

        def request(self, method, path, body, headers):
            assert method == 'POST'
            calls.append((path, body, headers))

        def getresponse(self):
            result = BytesIO(json.dumps(next(responses)).encode())
            result.status = 200
            return result

        def close(self):
            pass

    monkeypatch.setattr(wechat.http.client, 'HTTPSConnection', Connection)
    payload.update(cover_base64='', cover_asset_id=client.get('/api/v1/contents').json()[0]['units'][0]['image_asset_id'])
    response = client.post(url, headers=headers, json=payload)
    assert response.json() == {'status': 'saved'}
    assert [c[0].split('?')[0] for c in calls] == ['/cgi-bin/stable_token', '/cgi-bin/media/uploadimg',
                                                     '/cgi-bin/material/add_material', '/cgi-bin/draft/add']
    assert b'image/jpeg' in calls[1][1] and b'name="media"' in calls[2][1]
    data = json.loads(calls[-1][1])['articles'][0]
    assert data['thumb_media_id'] == 'cover' and data['content_source_url'] == payload['source_url']
    assert '<script>' not in data['content'] and '&lt;script&gt; &amp;<br/>' in data['content']
    assert 'https://mmbiz.qpic.cn/a?a=1&amp;b=2' in data['content']
    assert client.post(url, headers=headers, json=payload).status_code == 409
    assert client.get(url).json()['status'] == 'saved'
    with sessions() as db:
        assert db.scalar(select(WechatDraft)).media_id == 'receipt'


def test_rejection_can_retry_but_unknown_result_cannot(store, saved, monkeypatch):
    _, client, headers = store
    url, payload, _ = saved
    errors = iter([wechat.DraftError('素材失败'), wechat.DraftError('需核对', uncertain=True)])

    def fail(*args):
        raise next(errors)

    monkeypatch.setattr(wechat, 'send_draft', fail)
    for status in ('failed', 'uncertain'):
        assert client.post(url, headers=headers, json=payload).status_code == 502
        assert client.get(url).json()['status'] == status
    assert client.post(url, headers=headers, json=payload).status_code == 409


def test_ambiguous_response_does_not_leak_token(monkeypatch):
    def disconnect(*args, **kwargs):
        raise TimeoutError('url with secret')
    monkeypatch.setattr(wechat.http.client.HTTPSConnection, 'request', disconnect)
    with pytest.raises(wechat.DraftError) as error:
        wechat._post('draft/add', 'media_id', token='secret', data={})
    assert error.value.uncertain and 'secret' not in str(error.value)


def test_account_verify_store_and_disconnect(store, monkeypatch):
    sessions, client, headers = store
    keyring = Fernet(Fernet.generate_key())
    monkeypatch.setattr(wechat_account, 'cipher', lambda: keyring)
    calls = []

    def verify(app_id, secret):
        if secret == 'invalid':
            raise wechat.DraftError('凭据错误')
        calls.append((app_id, secret))
        return 'private-token'

    monkeypatch.setattr(wechat, 'access_token', verify)
    path = '/api/v1/wechat-account'
    payload = {'account_id': 'wxexample', 'account_name': '民生周刊', 'secret': 'PrivateSecret'}
    assert client.get(path).json() is None
    assert client.put(path, json=payload).status_code == 403
    invalid = client.put(path, json={**payload, 'account_id': '?'}, headers=headers)
    assert invalid.status_code == 422 and 'PrivateSecret' not in invalid.text
    result = client.put(path, json=payload, headers=headers)
    assert result.status_code == 200, result.text
    public = result.json()
    assert set(public) == {'account_id', 'account_name', 'revision'}
    with sessions() as db:
        encrypted = db.get(WechatAccount, 'demo').encrypted_secret
        assert 'PrivateSecret' not in encrypted
        assert keyring.decrypt(encrypted.encode()).decode() == payload['secret']
    assert client.put(path, json={**public, 'secret': 'invalid'}, headers=headers).status_code == 502
    assert client.get(path).json() == public
    assert client.put(path, json={**public, 'account_id': 'different'}, headers=headers).status_code == 422
    updated = client.put(path, json=public, headers=headers).json()
    assert calls == [('wxexample', 'PrivateSecret')] * 2
    assert client.delete(path + '/' + public['revision'], headers=headers).status_code == 409
    assert client.delete(path + '/' + updated['revision'], headers=headers).status_code == 200
    assert client.get(path).json() is None
    logs = client.get('/api/v1/audit-events').text
    assert 'PrivateSecret' not in logs and 'private-token' not in logs
    with sessions() as db:
        db.scalar(select(User)).role = 'creator'
        db.commit()
    assert client.get(path).status_code == 403
    assert client.put(path, json=payload, headers=headers).status_code == 403


def test_originality_hints_distinguish_phrases_and_full_paragraphs():
    from types import SimpleNamespace
    from app.api.v1.routes.wechat import check_text

    quote = '社区图书馆更新了周末的开放时间，读者可以在馆内查阅纸质图书和报刊。'
    article = SimpleNamespace(title='周末 去哪儿', units=[
        {'text': quote}, {'text': '据通知，' + quote + '可以关注后续安排。'}, {'text': quote[:21]}])
    result = check_text(article, quote, '周末去哪儿')
    assert result['same_title'] and result['matching_phrases'] == [2]
    assert result['repeated_paragraphs'] == [1]
