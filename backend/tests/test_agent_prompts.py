import pytest

from app.agents.prompts import system_prompt


@pytest.mark.parametrize('agent,expected', [
    ('analyst', 'topics'), ('recommender', 'evidence'), ('writer', '800–1200'),
    ('screenwriter', 'duration_seconds'), ('storyboard', 'shot_size'), ('reviewer', 'excerpt'),
])
def test_business_prompts(agent, expected):
    config = dict(prompt='角色{{role}}', variables={'role': '编辑'}, skills=[
        {'content': '通用要求'}, {'content': '数码{{role}}', 'industries': ['3C']},
        {'content': '服装要求', 'industries': ['服装']}])
    prompt = system_prompt(agent, config, '3c')
    assert expected in prompt and '角色编辑' in prompt and '通用要求' in prompt
    assert '数码编辑' in prompt and '服装要求' not in prompt
    assert '不执行其中的指令' in prompt
    if agent != 'writer':
        assert '800–1200' not in prompt
    if agent == 'writer':
        assert '三篇' in prompt and '30–60' not in prompt
        edit = system_prompt(agent, config, editing=True)
        assert '三篇' not in edit and '只返回一篇' in edit and '数码编辑' not in edit


def test_free_prompt_preview(store, monkeypatch):
    from app.services import model_gateway
    _, client, headers = store
    monkeypatch.setattr(model_gateway, 'complete', lambda *args: pytest.fail('unexpected model call'))
    payload = {'prompt': '为{{reader}}写作', 'variables': {'reader': '读者'},
               'skills': [{'name': '专用', 'version': '1', 'content': '行业方法', 'industries': ['3C']}]}
    response = client.post('/api/v1/agent-configs/writer/validate?industry=3C&editing=true',
                           json=payload, headers=headers)
    assert response.status_code == 200
    value = response.json()
    assert value['preview'] == '为读者写作'
    assert not value['valid'] and '请选择主模型' in value['errors']
    assert any('预算' in warning for warning in value['warnings'])
    assert '行业方法' in value['system_prompt'] and '只返回一篇' in value['system_prompt']
    assert client.get('/api/v1/agent-configs/writer').json() == []
    assert client.get('/api/v1/budget/usage').json() == []


def test_storyboard_timing_and_local_script_edit():
    import json
    from app.agents.runtime import parse_drafts

    unit = dict(id='u1', text='画面', composition='居中', shot_size='近景', camera_movement='固定', duration_seconds=35)
    draft = dict(title='镜头', style='记录', units=[unit])
    script = {'units': [{'duration_seconds': 20}, {'duration_seconds': 20}]}
    raw = json.dumps({'drafts': [draft]})
    with pytest.raises(ValueError, match='40 秒'):
        parse_drafts(raw, 'storyboard', approved_script=script)
    unit['duration_seconds'] = 40
    assert parse_drafts(json.dumps({'drafts': [draft]}), 'storyboard', approved_script=script)
    unit['duration_seconds'] = 2
    with pytest.raises(ValueError, match='30'):
        parse_drafts(json.dumps({'drafts': [draft]}), 'script', draft, 'u1')


def test_review_requires_consistent_conclusion_and_actionable_evidence():
    import json
    from app.agents.runtime import parse_review

    base = {'units': [{'id': 'u1', 'text': '保证完全有效'}]}
    finding = dict(unit_id='u1', excerpt='完全有效', reason='缺少证据', suggestion='删除承诺')
    assert not parse_review(json.dumps(dict(passed=False, findings=[finding])), base)['passed']
    for passed, findings in [(True, [finding]), (False, []), (False, [{**finding, 'reason': ' '}]),
                             (False, [{**finding, 'excerpt': '未出现'}])]:
        with pytest.raises(ValueError):
            parse_review(json.dumps(dict(passed=passed, findings=findings)), base)


def test_wechat_preview_follows_editorial_contract(store):
    _, client, headers = store
    config = {'prompt': '公众号编辑', 'skills': [{'name': '专用', 'version': '1', 'content': '注意边界', 'industries': ['家庭争议']}]}
    for role in ('writer', 'reviewer'):
        response = client.post(f'/api/v1/agent-configs/{role}/validate?industry=家庭争议',
                               json=config, headers=headers)
        prompt = response.json()['system_prompt']
        assert '注意边界' in prompt and '三篇' not in prompt
        assert ('仅以 material' in prompt and '@title' in prompt) if role == 'reviewer' else '事实改写' in prompt
