"""Fetch bounded public rankings and follow only canonical, same-publisher articles."""
import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from html import unescape

import httpx

from app.collectors.base import FetchBatch, SourceAdapter, SourceItem, recent_ranked
from app.collectors.douyin_hot import CollectionError
from app.collectors.ifanr import ArticleText


def required(pattern, text):
    match = re.search(pattern, text, re.S)
    if not match:
        raise ValueError('Missing article field')
    return match[1].strip()


class RankedArticles(SourceAdapter):
    allowed_fields = frozenset({'id', 'title', 'author', 'published_at', 'tags', 'body', 'images', 'rank', 'like'})

    def __init__(self, transport=None):
        self.transport = transport

    async def read(self, client, url):
        async with client.stream('GET', url) as response:
            if response.status_code in (401, 403, 412, 429):
                raise CollectionError('来源限制访问，已停止本轮采集。', blocked=True)
            if response.status_code != 200:
                raise ValueError('HTTP ' + str(response.status_code))
            data = bytearray()
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 2_000_000:
                    raise ValueError('Response too large')
            return data.decode('utf-8-sig')

    async def fetch(self, cursor=None, since=None):
        try:
            async with asyncio.timeout(45), httpx.AsyncClient(
                timeout=6, transport=self.transport, follow_redirects=False, trust_env=False,
                headers={'User-Agent': 'Mozilla/5.0', 'Accept-Encoding': 'identity'},
            ) as client:
                rows = self.ranking(await self.read(client, self.endpoint))
                items, seen = [], set()
                failures = 0
                for rank, row in enumerate(rows[:20], 1):
                    if not row or row['url'] in seen:
                        continue
                    seen.add(row['url'])
                    try:
                        page = await self.read(client, row['url'])
                        article = self.normalize({**row, 'page': page, 'rank': rank})
                    except (ValueError, TypeError, KeyError, AttributeError, IndexError, OverflowError, httpx.HTTPError):
                        failures += 1
                        continue
                    if (article and article.is_illustrated_article
                            and recent_ranked(article.published_at, rank, datetime.now(timezone.utc))):
                        items.append(article)
                if failures and failures == len(seen):
                    raise CollectionError('榜单获取成功，但所有文章详情均读取失败。')
                return FetchBatch(items=items, raw_count=len(rows), detail_failures=failures)
        except (ValueError, TypeError, KeyError, AttributeError, TimeoutError, httpx.HTTPError):
            raise CollectionError('热门榜单请求失败、超时或页面结构变化。') from None

    def article(self, raw, title, published, parser, markup, author, tags, metrics):
        body = parser.extract(markup)
        if parser.has_video or (parser.images and not body and not parser.depth):
            return None
        if not title.strip() or not body or parser.depth:
            raise ValueError('Incomplete article')
        images = list(parser.images)
        return SourceItem(source_id=self.source_id, source_item_id=raw['id'], source_url=raw['url'],
                          content_type='article', title=title.strip()[:300], rank=raw['rank'],
                          published_at=published, author=(author or '').strip()[:150] or None,
                          tags=list(dict.fromkeys(t.strip()[:80] for t in tags if t and t.strip()))[:50],
                          body=body, summary=body[:240], image_urls=images, image_positions=parser.image_positions,
                          cover_url=images[0] if images else None, metrics=metrics)


class ITHomeDaily(RankedArticles):
    source_id = 'ithome_daily'
    endpoint = 'https://www.ithome.com/'

    def ranking(self, page):
        # Other sections reuse d-1. Only links in the daily tab of the ranking count.
        section = required(r'<div\b[^>]*\bid="rank"[^>]*>.*?<ul\b[^>]*\bid="d-1"[^>]*>(.*?)</ul>', page)
        links = re.findall(r'<a\b[^>]*\bhref="([^"]+)"', section)
        rows = []
        for url in links:
            match = re.fullmatch(r'https://www\.ithome\.com/((?:\d{1,4}/){1,2}\d{3})\.htm', url)
            rows.append({'url': url, 'id': match[1].replace('/', '')} if match else None)
        if not any(rows):
            raise ValueError('Daily list missing')
        return rows

    def normalize(self, raw):
        page = raw['page']
        title = unescape(required(r'<h1[^>]*>([^<]+)</h1>', page))
        date = required(r'<span id="pubtime_baidu">([^<]+)</span>', page)
        published = datetime.strptime(date, '%Y/%m/%d %H:%M:%S').replace(
            tzinfo=timezone(timedelta(hours=8))).astimezone(timezone.utc)
        authors = re.findall(r'<span id="author_baidu">[^<]*<strong>([^<]+)</strong>', page)
        tags = re.findall(r'<meta name="keywords" content="([^"]+)"', page)
        return self.article(raw, title, published, ArticleText('img.ithome.com', 'paragraph'),
                            page, unescape(authors[0]) if authors else None,
                            unescape(tags[0]).split(',') if tags else [], {})


class ThePaperHot(RankedArticles):
    source_id = 'thepaper_hot'
    endpoint = 'https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar'

    def ranking(self, page):
        entries = json.loads(page)['data']['hotNews']
        if not isinstance(entries, list):
            raise ValueError('Invalid ranking')
        rows = []
        for rank, entry in enumerate(entries, 1):
            key = str(entry.get('contId', ''))
            if (not re.fullmatch(r'[0-9]{1,20}', key) or entry.get('contType') != 0
                    or entry.get('paywalled') or entry.get('forwardType') != '0'):
                rows.append(None)
                continue
            timestamp = entry.get('pubTimeLong')
            if type(timestamp) is int and 0 < timestamp < 4102444800000:
                published = datetime.fromtimestamp(timestamp / 1000, timezone.utc)
                if not recent_ranked(published, rank, datetime.now(timezone.utc)):
                    rows.append(None)
                    continue
            rows.append({'url': 'https://www.thepaper.cn/newsDetail_forward_' + key,
                         'id': key, 'likes': entry.get('praiseTimes')})
        return rows

    def normalize(self, raw):
        payload = required(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', raw['page'])
        article = json.loads(payload)['props']['pageProps']['detailData']['contentDetail']
        if str(article['contId']) != raw['id']:
            raise ValueError('Wrong article')
        if (article.get('contType') != 0 or article.get('paywalled') or article.get('videoDTOList')
                or article.get('isWechatVideo') or article.get('audioDTOList')):
            return None
        timestamp = article['publishTime']
        if type(timestamp) is not int or not 0 < timestamp < 4102444800000:
            raise ValueError('Invalid publication time')
        published = datetime.fromtimestamp(timestamp / 1000, timezone.utc)
        likes = str(raw['likes'])
        metrics = {'like': int(likes)} if re.fullmatch(r'[0-9]{1,15}', likes) else {}
        tags = [t.get('tag') for t in article.get('tagList') or [] if isinstance(t, dict)]
        return self.article(raw, article['name'], published, ArticleText('thepaper.cn'),
                            article['content'], article.get('author'), tags, metrics)
