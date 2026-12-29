import asyncio
import json
from datetime import datetime, timedelta

import httpx
from sqlalchemy import select

from app.collectors.channels import CHINA, ChinaNews, GmwSchool, Parenting, Relationships, WorkerHealth
from app.collectors.registry import SECTIONS
from app.models import SourceConfiguration
from app.services.article_categories import category
from app.services.collection_scheduler import save_items


BODY = '亲子阅读的关键是给孩子留出提问和思考的时间，允许孩子有自己的看法。'


def test_family_sections_collect_body_only_deduplicate_and_keep_original_dates(store):
    sessions, client, _ = store
    day = datetime.now(CHINA) - timedelta(days=200)
    base = f'https://www.cnwomen.com.cn/{day:%Y/%m/%d}/'
    urls = [base + f'{key}.html' for key in (111111, 111111, 222222, 333333, 444444)]
    urls.append(urls[0].replace('cnwomen.com.cn', 'invalid.example'))

    def request(req):
        if str(req.url) in (Relationships.endpoint, Parenting.endpoint):
            return httpx.Response(200, json={'info': [{'url': url} for url in urls]})
        assert str(req.url).startswith(base)
        extra = {'111111': '', '222222': '<img src="http://images.cnwomen.com.cn:80/book.jpg">',
                 '333333': '<video></video>'}.get(req.url.path.split('/')[-1][:-5])
        if extra is None:
            return httpx.Response(404)
        return httpx.Response(200, text=f"""
            <p class="f_container_title">家庭阅读</p><p class="f_container_source">作者：编辑</p>
            <p>{BODY}</p>{extra}<ul class="f_container_ul"><li>{day:%Y-%m-%d}</li></ul>尾部导航""")

    transport = httpx.MockTransport(request)
    assert not asyncio.run(Parenting(transport).fetch()).raw_count
    batch = asyncio.run(Relationships(transport).fetch())
    assert batch.raw_count == 4 and batch.detail_failures == 1
    first, second = batch.items
    assert first.body == BODY and not first.image_urls and first.rank is None
    assert second.image_urls == ['https://images.cnwomen.com.cn/book.jpg'] and second.image_positions == [1]
    with sessions() as db:
        assert save_items(db, 'demo', Relationships.source_id, batch.items)['inserted'] == 2
        db.commit()
        assert save_items(db, 'demo', Relationships.source_id, batch.items)['updated'] == 2
        db.commit()
    rows = client.get('/api/v1/hotspots?feed_only=true').json()
    assert len(rows) == 2
    assert all(row['category'] == '家庭情感' and not row['recent_hot'] for row in rows)


def test_relationships_skip_events_and_repeated_headlines():
    titles = ['工作会议召开', '怎样和伴侣沟通', '<font>怎样和伴侣沟通</font>', '母女的相处']
    links = Relationships().links(json.dumps({'info': [
        dict(title=t, url=f'https://www.cnwomen.com.cn/2026/02/03/{idx}.html')
        for idx, t in enumerate(titles, 123456)]}))
    assert [row['id'] for row in links] == ['123457', '123459']


def test_newswire_mixes_sections_and_keeps_only_article():
    wire = ChinaNews()
    rows = wire.links(''.join(f'<a href="/{channel}/2026/04-05/{key}.shtml">新闻</a>'
                              for channel, key in [('sh', 111111), ('sh', 222222), ('gj', 333333),
                                                   ('gj', 333333), ('video', 444444)]))
    assert [row['id'] for row in rows] == ['111111', '333333', '222222']
    item = wire.normalize(dict(**rows[0], rank=None, page=f"""
        <h1 class="content_left_title">亲子阅读活动</h1><span id="pubtime_baidu">2026-04-05 12:00:00</span>
        <div class="left_zw"><p>{BODY}</p><table class="adInContent">广告</table></div>推荐"""))
    assert item.body == BODY
    assert category(item.source_id, item.title, [], item.source_url) == '亲子教育'
    assert category(wire.source_id, '代表团抵达', [], rows[1]['url']) == '国际新闻'


def test_newspaper_templates():
    row, = GmwSchool().links('<a href="2026-04/05/content_123456.htm">标题</a>')
    item = GmwSchool().normalize(dict(**row, rank=None, page=f"""
        <h1 class="u-title" id="articleID">校园新闻</h1><div class="u-mainText" id="ContentPh">
        <p>{BODY}</p><div class="m-zbTool liability">责编</div></div>
        <!--enpproperty <articleid>123456</articleid><date>2026-04-05 09:00:00.0</date>-->"""))
    assert item.body == BODY and item.published_at.hour == 1
    row, = WorkerHealth().links('<a href="/c/2026-04-05/123456.shtml">标题</a>')
    item = WorkerHealth().normalize(dict(**row, rank=None, page=f"""
        <h1 class="ctitle">健康阅读</h1><meta name="publishdate" content="2026-04-05 11:12:13">
        <div class="ccontent"><img src="/upload/test.jpg">{BODY}</div>尾部"""))
    assert item.body == BODY and item.cover_url == 'https://www.workercn.cn/upload/test.jpg'
    assert WorkerHealth().normalize(dict(**row, rank=None, page="""
        <h1 class="ctitle">图片解读</h1><meta name="publishdate" content="2026-04-05 11:12:13">
        <div class="ccontent"><img src="/upload/test.jpg"></div>""")) is None
    assert category('cnwomen_home', '育儿心事，家庭对话', []) == '亲子教育'
    assert category('gmw_life', '夜间门诊让群众就医更方便', ['儿童医院']) == '健康科普'
    assert category('gmw_life', '寒冷四级预警', ['旅游项目']) == '生活方式'


def test_subscribe_missing_sections_preserves_disabled_sources(store):
    sessions, client, csrf = store
    url = '/api/v1/sources/enable-sections'
    assert client.post(url).status_code == 403
    assert set(client.post(url, headers=csrf).json()['added']) == set(SECTIONS)
    with sessions() as db:
        rows = db.scalars(select(SourceConfiguration)).all()
        assert all(row.enabled and row.interval_minutes == SECTIONS[row.adapter].interval for row in rows)
        rows[0].enabled = False
        db.commit()
    assert client.post(url, headers=csrf).json()['added'] == []
    rows = client.get('/api/v1/sources').json()
    assert len(rows) == len(SECTIONS) and sum(not row['enabled'] for row in rows) == 1
