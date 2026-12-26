import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.collectors.douyin_hot import CollectionError, DouyinHotAdapter
from app.collectors.ifanr import IfanrAdapter
from app.collectors.public_boards import BilibiliPopularAdapter
from app.db import Base, get_db
from app.main import app
from app.models import Hotspot, User, CollectionRun, SourceConfiguration
from app.security import hash_password
from app.services.collection_scheduler import preflight, execute_collection, save_items


RSS = """<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"
 xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><item>
 <link>https://www.ifanr.com/123?tracking=demo</link><title>测试文章</title>
 <dc:creator>作者</dc:creator><pubDate>Thu, 01 Jan 2026 08:00:00 +0800</pubDate>
 <category>相机</category><category>相机</category>
 <description>短摘要</description><content:encoded><![CDATA[
 <p>第一段图文介绍，拍摄之前需要注意什么？</p><script>不要保留</script>
 <img src="https://s3.ifanr.com/a.jpg"><img src="https://s3.ifanr.com/a.jpg">
 <p>第二段，请根据场景选择不同的镜头。</p><img src="https://s3.ifanr.com/b.jpg">
 <img src="https://s3.ifanr.com.evil.example/a"><img src="http://127.0.0.1/a">
 ]]></content:encoded></item></channel></rss>"""


def feed(xml):
    return IfanrAdapter(httpx.MockTransport(lambda request: httpx.Response(200, text=xml)))


@pytest.mark.parametrize('xml', ['<html/>', 'not XML', '<!DOCTYPE rss><rss><channel/></rss>',
                                 RSS.replace('www.ifanr.com', 'evil.example')])
def test_reject_malformed_or_untrusted_feed(xml):
    with pytest.raises(CollectionError):
        asyncio.run(feed(xml).fetch())


def test_article_text_and_images():
    article = asyncio.run(feed(RSS).fetch()).items[0]
    assert article.source_item_id == '123' and article.rank is None
    assert article.author == '作者' and article.tags == ['相机']
    assert article.published_at.isoformat() == '2026-01-01T00:00:00+00:00'
    assert article.summary == '短摘要' and article.material_available
    assert article.body == '第一段图文介绍，拍摄之前需要注意什么？\n第二段，请根据场景选择不同的镜头。'
    assert article.image_urls == ['https://s3.ifanr.com/a.jpg', 'https://s3.ifanr.com/b.jpg']
    assert article.image_positions == [1, 2]
    assert article.cover_url == article.image_urls[0]
    snippet = asyncio.run(feed(RSS.replace('content:encoded', 'discarded')).fetch()).items[0]
    assert not snippet.body and not snippet.material_available


def test_cover_mirrors_and_metadata():
    topic = DouyinHotAdapter().normalize({'word': '相机', 'word_cover': {'url_list': [
        'https://douyinpic.com@bad.example/a', 'https://p3.douyinpic.com/a', 'https://p4.douyinpic.com/a']}})
    assert topic.cover_url == 'https://p3.douyinpic.com/a'
    assert not topic.image_urls and not topic.material_available
    video = BilibiliPopularAdapter().normalize({
        'bvid': 'BV1234567890', 'title': '相机测评', 'desc': '简介' * 30, 'pic': 'http://i0.hdslb.com/cover.jpg',
        'owner': {'name': '测评作者'}, 'pubdate': 1700000000, 'tname': '数码',
        'stat': {'view': 123, 'like': 0, 'reply': 6, 'share': '8', 'favorite': -1, 'coin': True}})
    assert video.cover_url == 'https://i0.hdslb.com/cover.jpg'
    assert video.author == '测评作者' and video.tags == ['数码'] and video.published_at
    assert video.metrics == {'view': 123, 'like': 0, 'reply': 6, 'share': 8, 'hot_value': 123}
    assert not video.material_available and not video.body and video.summary == '简介' * 30


@pytest.fixture
def store():
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    def test_db():
        with sessions() as db:
            yield db

    with sessions() as db:
        db.add(User(username='test', role='admin', password_hash=hash_password('TestPassword123!')))
        db.commit()
    app.dependency_overrides[get_db] = test_db
    client = TestClient(app)
    try:
        login = client.post('/api/v1/auth/login', json={'username': 'test', 'password': 'TestPassword123!'})
        assert login.status_code == 200
        yield sessions, client, {'X-CSRF-Token': client.cookies['loom_csrf']}
    finally:
        client.close()
        app.dependency_overrides.pop(get_db)
        engine.dispose()


ARTICLE = """<div>第一段图文介绍，拍摄之前需要注意什么？</div>
<img src="//img.ithome.com/images/v2/t.png" data-original="//img.ithome.com/a.jpg">
<p>第二段，请根据场景选择不同的镜头。</p><img src="https://img.ithome.com/b.jpg">"""


def test_feed_refresh_excludes_legacy_topics_but_keeps_workflow_lookup(store):
    sessions, client, _ = store
    with sessions() as db:
        for title, kind, content, tenant in [
            ('news', 'ithome_daily', 'article', 'demo'), ('note', 'manual', 'text', 'demo'),
            ('legacy', 'weibo_hot', 'text', 'demo'), ('clip', 'bilibili_popular', 'video', 'demo'),
            ('other', 'manual', 'article', 'other'),
        ]:
            db.add(Hotspot(tenant_id=tenant, title=title, source_kind=kind, content_type=content))
        db.commit()
    assert {r['title'] for r in client.get('/api/v1/hotspots?feed_only=true').json()} == {'news', 'note'}
    assert {r['title'] for r in client.get('/api/v1/hotspots').json()} == {'news', 'note', 'legacy', 'clip'}


def test_article_ingestion_detail_and_workflow_snapshot(store, daily_board):
    sessions, client, csrf = store
    with sessions() as db:
        src = SourceConfiguration(tenant_id='demo', name='图文', adapter='ithome_daily',
                                  industry='通用', keywords=[], interval_minutes=60)
        db.add(src)
        db.flush()
        run = preflight(db, src, 'manual')
        db.commit()
    execute_collection(run.id, sessions, lambda: daily_board(ARTICLE))
    with sessions() as db:
        assert db.get(CollectionRun, run.id).counts['images'] == 2
        save_items(db, 'other', 'ithome_daily', asyncio.run(daily_board(ARTICLE).fetch()).items)
        db.commit()
        foreign = db.scalar(select(Hotspot).where(Hotspot.tenant_id == 'other'))
    assert client.get('/api/v1/hotspots/' + foreign.id).status_code == 404
    listing = client.get('/api/v1/hotspots').json()
    assert len(listing) == 1 and 'body' not in listing[0] and 'image_urls' not in listing[0]
    assert listing[0]['recent_hot'] and listing[0]['source_metrics']['rank'] == 1
    assert 'image_positions' not in listing[0]
    assert listing[0]['cover_url'] == 'https://img.ithome.com/a.jpg'
    key = listing[0]['id']
    detail = client.get('/api/v1/hotspots/' + key).json()
    assert detail['body'] and len(detail['image_urls']) == 2
    assert detail['image_positions'] == [1, 2]
    workflow = client.post('/api/v1/workflows', json={'hotspot_id': key}, headers=csrf).json()
    with sessions() as db:
        second = preflight(db, db.get(SourceConfiguration, src.id), 'manual')
        db.commit()
    execute_collection(second.id, sessions, lambda: daily_board(ARTICLE.replace('第一段', '修订版')))
    assert client.get('/api/v1/hotspots/' + key).json()['body'].startswith('修订版')
    workspace = client.get('/api/v1/workflows/' + workflow['id'] + '/workspace').json()
    assert workspace['material'] == detail['body'] and workspace['rights_confirmed'] is False
    assert workspace['step'] == 'material_review'


def test_note_import_is_atomic_and_deduplicates_canonical_urls(store):
    sessions, client, csrf = store
    endpoint = '/api/v1/hotspots/xiaohongshu/import'
    url = 'https://www.xiaohongshu.com/explore/' + 'a' * 24
    note = {'title': '笔记', 'source_url': url + '?tracking=secret', 'body': '笔记正文',
            'image_urls': ['https://ci.xhscdn.com/01.jpg'], 'tags': ['户外'], 'metrics': {'like': 0, 'favorite': 6}}
    assert client.post(endpoint, json=[note]).status_code == 403
    for invalid in [{'source_url': 'https://example.com/a'}, {'image_urls': ['https://localhost/p']}, {'image_urls': []},
                    {'metrics': {'like': -5}}, {'metrics': {'material_available': 1}},
                    {'image_urls': ['https://evil.example\\@xhscdn.com/a']}]:
        assert client.post(endpoint, json=[note, {**note, **invalid}], headers=csrf).status_code == 422
    assert client.get('/api/v1/hotspots').json() == []
    assert client.post(endpoint, json=[note, note], headers=csrf).json()['inserted'] == 1
    assert client.post(endpoint, json=[{**note, 'source_url': url, 'body': '新正文'}], headers=csrf).json()['updated'] == 1
    row, = client.get('/api/v1/hotspots').json()
    assert row['source_url'] == url and row['source_kind'] == 'xiaohongshu_notes'
    assert not row['recent_hot']
    assert row['source_metrics']['like'] == 0 and row['source_metrics']['favorite'] == 6
    assert client.get('/api/v1/hotspots/' + row['id']).json()['body'] == '新正文'
    with sessions() as db:
        user = db.scalar(select(User))
        user.role = 'viewer'
        db.commit()
    assert client.post(endpoint, json=[note], headers=csrf).status_code == 403


def test_mixed_feed_rejects_videos_and_incomplete_articles_without_erasing_saved_body(store, daily_board):
    sessions, _, _ = store
    with sessions() as db:
        src = SourceConfiguration(tenant_id='demo', name='图文', adapter='ithome_daily',
                                  industry='通用', keywords=[], interval_minutes=60)
        db.add(src)
        db.flush()
        run = preflight(db, src, 'manual')
        db.commit()
    video = ARTICLE + '<video></video>'
    external = ARTICLE.replace('img.ithome.com', 'bad.example')
    abstract = '只有摘要<img src="//img.ithome.com/images/v2/t.png">'
    execute_collection(run.id, sessions, lambda: daily_board(ARTICLE, video, external, abstract, None))
    with sessions() as db:
        result = db.get(CollectionRun, run.id)
        assert result.counts['received'] == 5 and result.counts['filtered'] == 3
        assert result.counts['detail_failures'] == 1
        assert result.counts['inserted'] == 1
        second = preflight(db, db.get(SourceConfiguration, src.id), 'manual')
        db.commit()
    execute_collection(second.id, sessions, lambda: daily_board(abstract))
    with sessions() as db:
        result = db.get(CollectionRun, second.id)
        assert result.status == 'empty' and result.counts['updated'] == 0
        saved, = db.scalars(select(Hotspot)).all()
        assert saved.source_item_id == '1047123' and saved.body and len(saved.image_urls) == 2
