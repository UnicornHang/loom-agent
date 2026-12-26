import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.collectors.base import recent_ranked
from app.collectors.douyin_hot import CollectionError
from app.collectors.ranked_articles import ITHomeDaily, ThePaperHot
from app.schemas import HotspotRead


def test_recent_ranked_uses_publication_not_collection_time():
    now = datetime.now(timezone.utc)
    assert recent_ranked(now - timedelta(hours=72), 2, now)
    assert recent_ranked(now.replace(tzinfo=None), 1, now)
    for rank in (None, 0, -1, True, '1'):
        assert not recent_ranked(now, rank, now)
    for published in (None, now + timedelta(seconds=1), now - timedelta(hours=72, seconds=1)):
        assert not recent_ranked(published, 1, now)
    row = HotspotRead(id='abc', title='过期图文', source_kind='ithome_daily', content_type='article',
                      created_at=now, collected_at=now, published_at=now - timedelta(days=4),
                      source_metrics={'image_count': 1, 'rank': 1})
    assert not row.recent_hot


def test_daily_rank_does_not_shift_after_rejections(daily_board):
    batch = asyncio.run(daily_board(None, '文字', '正文<img src="//img.ithome.com/test.jpg">').fetch())
    assert batch.raw_count == 3 and batch.detail_failures == 1
    item, = batch.items
    assert item.rank == 3 and item.body == '正文' and item.author == '测试作者'
    assert timedelta(minutes=59) < datetime.now(timezone.utc) - item.published_at < timedelta(minutes=61)


def test_article_images_before_text_and_in_groups(daily_board):
    a, b, c = [f'<img src="//img.ithome.com/{name}.jpg">' for name in 'abc']
    article = a + '<p>第一段</p>' + b + a + c + '<p>第二段</p>'
    item, = asyncio.run(daily_board(article).fetch()).items
    assert item.body == '第一段\n第二段'
    assert item.image_positions == [0, 1, 1]


def test_daily_never_follows_untrusted_links():
    def response(request):
        assert str(request.url) == ITHomeDaily.endpoint
        return httpx.Response(200, text='<div id="rank"><ul id="d-1"><a href="https://evil.example/">x</a></ul></div>')
    with pytest.raises(CollectionError):
        asyncio.run(ITHomeDaily(httpx.MockTransport(response)).fetch())


def test_paper_preserves_hot_news_order_and_filters_detail_media():
    now = datetime.now(timezone.utc)
    timestamp = int(now.timestamp() * 1000)
    old = timestamp - 73 * 3600 * 1000
    base = {'contType': 0, 'forwardType': '0', 'pubTimeLong': timestamp, 'praiseTimes': '321'}
    rows = [{**base, 'contId': str(i), **extra} for i, extra in enumerate([
        {'contType': 1}, {'paywalled': True}, {'pubTimeLong': old}, {'contId': '../5'}, {}, {}, {}, {}, {},
    ])]
    requested = []

    def response(request):
        if str(request.url) == ThePaperHot.endpoint:
            return httpx.Response(200, json={'data': {'hotNews': rows}})
        assert request.url.host == 'www.thepaper.cn'
        key = request.url.path.split('_')[-1]
        requested.append(key)
        detail = {'contId': key, 'name': '文章', 'contType': 0, 'publishTime': timestamp, 'author': '作者',
                  'content': '<p>文章正文</p><img src="https://imgpai.thepaper.cn/a.jpg">'}
        if key == '4':
            detail['videoDTOList'] = [{'id': 1}]
        elif key == '5':
            detail['content'] += '<iframe></iframe>'
        elif key == '6':
            detail['publishTime'] = old
        elif key == '7':
            detail['contId'] = 'wrong'
        data = {'props': {'pageProps': {'detailData': {'contentDetail': detail}}}}
        return httpx.Response(200, text=f'<script id="__NEXT_DATA__">{json.dumps(data)}</script>')

    batch = asyncio.run(ThePaperHot(httpx.MockTransport(response)).fetch())
    assert requested == ['4', '5', '6', '7', '8']
    assert batch.raw_count == 9 and batch.detail_failures == 1
    item, = batch.items
    assert item.rank == 9 and item.metrics == {'like': 321}
    assert item.source_item_id == '8' and item.body == '文章正文'
    assert item.image_urls == ['https://imgpai.thepaper.cn/a.jpg']
    assert item.image_positions == [1]
    assert item.published_at == datetime.fromtimestamp(timestamp / 1000, timezone.utc)
