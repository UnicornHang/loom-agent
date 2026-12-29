"""Publisher sections with canonical article URLs, independent of popularity rankings."""
import asyncio
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from html import unescape
import json
import re

import httpx

from app.collectors.base import FetchBatch
from app.collectors.douyin_hot import CollectionError
from app.collectors.ifanr import ArticleText
from app.collectors.ranked_articles import RankedArticles, required
from app.services.article_categories import CHINA_NEWS

CHINA = timezone(timedelta(hours=8))


def date_time(value):
    return datetime.fromisoformat(value).replace(tzinfo=CHINA).astimezone(timezone.utc)


def plain(markup):
    return unescape(re.sub(r'<[^>]*>', '', markup)).replace('\u200b', '').strip()


def section_text(page, name):
    # Parse only the matching div; ignore page navigation and recommended articles.
    opening = required(r'(<div\s+class="' + name + r'"[^>]*>)', page)
    return page.replace(opening, '<div id="loom-content">', 1)


class Section(RankedArticles):
    days = 14
    limit = 10
    interval = 180

    @classmethod
    def accepts(cls, item, now):
        return (item.content_type == 'article' and item.material_available and item.published_at is not None
                and item.published_at.tzinfo is not None and now - timedelta(days=cls.days) <= item.published_at <= now)

    async def fetch(self, cursor=None, since=None):
        now = datetime.now(timezone.utc)
        batch = FetchBatch(items=[])
        try:
            async with asyncio.timeout(48), httpx.AsyncClient(timeout=15, transport=self.transport,
                    follow_redirects=False, trust_env=False,
                    headers={'User-Agent': 'Mozilla/5.0', 'Accept-Encoding': 'gzip'}) as client:
                rows = self.links(await self.read(client, self.endpoint))
                if not rows:
                    raise ValueError('No canonical links')
                recent = [row for row in rows if (now - timedelta(days=self.days+1)).date() <=
                          row['date'].date() <= now.date()][:self.limit]
                batch.raw_count = len(recent)
                for row in recent:
                    try:
                        page = await self.read(client, row['url'])
                        item = self.normalize({**row, 'page': page, 'rank': None})
                        if item and self.accepts(item, now):
                            batch.items.append(item)
                    except (ValueError, TypeError, KeyError, IndexError, httpx.HTTPError):
                        batch.detail_failures += 1
                if recent and batch.detail_failures == len(recent):
                    raise CollectionError('栏目可访问，但文章详情均读取失败。')
        except TimeoutError:
            if not batch.items:
                raise CollectionError('栏目请求超时，请稍后再试。') from None
            batch.detail_failures = batch.raw_count - len(batch.items)
        except (ValueError, KeyError, TypeError, httpx.HTTPError):
            raise CollectionError('栏目请求失败或列表格式变化。') from None
        return batch


class ChinaNews(Section):
    name = '中新网 · 滚动新闻'
    source_id = 'chinanews_latest'
    endpoint = 'https://www.chinanews.com.cn/scroll-news/news1.html'
    limit = 18
    interval = 60

    def links(self, page):
        # Interleave sections so that a burst in one newsroom cannot fill the batch.
        groups = defaultdict(list)
        seen = set()
        for channel, year, day, key in re.findall(
                r'<a\b[^>]*\shref="/([a-z]+)/(20\d\d)/(\d\d-\d\d)/(\d{5,12})\.shtml"', page):
            if channel not in CHINA_NEWS or key in seen:
                continue
            seen.add(key)
            url = f'https://www.chinanews.com.cn/{channel}/{year}/{day}/{key}.shtml'
            groups[channel].append(dict(id=key, url=url, date=date_time(year + '-' + day)))
        return [rows[i] for i in range(self.limit) for rows in groups.values() if i < len(rows)]

    def normalize(self, raw):
        page = raw['page']
        title = plain(required(r'<h1 class="content_left_title">(.*?)</h1>', page))
        published = date_time(required(r'<span id="pubtime_baidu">([^<]+)</span>', page))
        sources = re.findall(r'<span id="source_baidu">(.*?)</span>', page, re.S)
        source = plain(sources[0]).removeprefix('来源：') if sources else ''
        markup = section_text(page, 'left_zw')
        markup = re.sub(r'<table\b[^>]*class="adInContent".*?</table>|<div class="adEditor">.*?<!--编辑姓名end--></div>', '', markup, flags=re.S)
        return self.article(raw, title, published, ArticleText('chinanews.com.cn', 'loom-content'),
                            markup, source, [], {})


class WorkerNews(Section):
    def links(self, page):
        rows = {}
        for day, key in re.findall(r'<a\b[^>]*\shref="/c/(20\d\d-\d\d-\d\d)/(\d{5,12})\.shtml"', page):
            rows[key] = dict(id=key, url=f'https://www.workercn.cn/c/{day}/{key}.shtml', date=date_time(day))
        return sorted(rows.values(), key=lambda row: row['date'], reverse=True)

    def normalize(self, raw):
        page = raw['page']
        title = plain(required(r'<h1 class="ctitle">(.*?)</h1>', page))
        published = date_time(required(r'<meta name="publishdate" content="([^"]+)"', page))
        source = re.findall(r'<div class="reporter">.*?<span>(.*?)</span>', page, re.S)
        markup = section_text(page, 'ccontent').replace('src="/upload/', 'src="https://www.workercn.cn/upload/')
        return self.article(raw, title, published, ArticleText('workercn.cn', 'loom-content'),
                            markup, plain(source[0]) if source else '', [], {})


class WorkerSociety(WorkerNews):
    name, source_id = '中工网 · 民生', 'worker_society'
    endpoint = 'https://www.workercn.cn/society/'


class WorkerHealth(WorkerNews):
    name, source_id = '中工网 · 健康', 'worker_health'
    endpoint = 'https://www.workercn.cn/health/'


class WorkerRights(WorkerNews):
    name, source_id = '中工网 · 权益', 'worker_rights'
    endpoint = 'https://www.workercn.cn/right/'


class WomenNews(Section):
    days = 90
    interval = 720
    limit = 8
    article_url = re.compile(r'https://www\.cnwomen\.com\.cn/(20\d\d/\d\d/\d\d)/(\d{5,14})\.html')

    def urls(self, page):
        for entry in json.loads(page)['info']:
            if isinstance(entry, dict) and isinstance(entry.get('url'), str):
                yield entry['url']

    def links(self, page):
        rows = {}
        for url in self.urls(page):
            match = self.article_url.fullmatch(url)
            if match:
                rows[match[2]] = dict(url=url, id=match[2], date=date_time(match[1].replace('/', '-')))
        return sorted(rows.values(), key=lambda row: row['date'], reverse=True)

    def normalize(self, raw):
        page = raw['page']
        title = plain(required(r'<p class="f_container_title">(.*?)</p>', page))
        block = re.search(r'<p class="f_container_source">(.*?)</p>(.*?)<ul class="f_container_ul">(.*?)</ul>', page, re.S)
        if not block:
            raise ValueError('Missing body')
        source, markup, footer = block.groups()
        author = re.findall(r'作者：([^<]*)', source)
        published = date_time(required(r'(20\d\d-\d\d-\d\d)', footer))
        markup = markup.replace('http://images.cnwomen.com.cn:80/', 'https://images.cnwomen.com.cn/')
        return self.article(raw, title, published, ArticleText('cnwomen.com.cn'), markup,
                            plain(author[0]) if author else '', [], {})


class FamilyNews(WomenNews):
    name, source_id = '中国妇女网 · 家庭生活', 'cnwomen_home'
    endpoint = 'https://www.cnwomen.com.cn/'

    def urls(self, page):
        for url, text in re.findall(r'<a\b[^>]*\shref="([^"]+)"[^>]*>(.*?)</a>', page, re.S):
            if re.search('婚|爱人|家庭(?!教育)|父亲|婆媳|妈妈|夫妻|亲情|孝|伴侣|家风|父母|母亲', plain(text)):
                yield url


class Relationships(WomenNews):
    name, source_id = '中国妇女网 · 情感专栏', 'cnwomen_family'
    endpoint = 'https://www.cnwomen.com.cn/cnwomen/qg/NewsList_0.json'
    days = 4 * 365
    interval = 1440
    limit = 20

    def urls(self, page):
        # The same article can be listed with two IDs alongside event notices.
        seen = set()
        for entry in json.loads(page)['info']:
            if not isinstance(entry, dict) or not isinstance(entry.get('url'), str):
                continue
            title = plain(str(entry.get('title') or ''))
            if title and (title in seen or not re.search(
                    '伴侣|亲密|关系|相处|夫妻|婚姻|婚恋|恋爱|结婚|离婚|婆家|婆媳|老公|妻子|丈夫|父母|妈妈|爸爸|代际|母女|父子|沟通', title)):
                continue
            if self.article_url.fullmatch(entry['url']):
                seen.add(title)
                yield entry['url']


class Parenting(WomenNews):
    name, source_id = '中国妇女网 · 亲子', 'cnwomen_parenting'
    endpoint = 'https://www.cnwomen.com.cn/cnwomen/qz/NewsList_0.json'


class Education(WomenNews):
    name, source_id = '中国妇女网 · 家庭教育', 'cnwomen_education'
    endpoint = 'https://www.cnwomen.com.cn/cnwomen/jt/jtjy/NewsList_0.json'


class Guangming(Section):
    interval = 360

    def links(self, page):
        rows = {}
        for month, day, key in re.findall(r'<a\b[^>]*\shref="(20\d\d-\d\d)/(\d\d)/content_(\d{6,12})\.htm"', page):
            url = f'{self.endpoint}{month}/{day}/content_{key}.htm'
            rows[key] = dict(id=key, url=url, date=date_time(month + '-' + day))
        return sorted(rows.values(), key=lambda row: row['date'], reverse=True)

    def normalize(self, raw):
        page = raw['page']
        if required(r'<articleid>(\d+)</articleid>', page) != raw['id']:
            raise ValueError('Mismatched article')
        if 'id="ContentPh"' not in page:
            return None  # Photo albums and other non-article formats
        title = plain(required(r'<h1 class="u-title"[^>]*>(.*?)</h1>', page))
        published = date_time(required(r'<date>([^<]+)</date>', page))
        authors = re.findall(r'<author>([^<]+)</author>', page)
        tags = re.findall(r'<keyword>([^<]+)</keyword>', page)
        page = re.sub(r'<div class="m-zbTool liability">.*?</div>', '', page, flags=re.S)
        return self.article(raw, title, published, ArticleText('gmw.cn', 'ContentPh'), page,
                            authors[0] if authors else '', tags[0].split(',') if tags else [], {})


class GmwSchool(Guangming):
    name, source_id = '光明网 · 教育', 'gmw_edu'
    endpoint = 'https://edu.gmw.cn/'


class GmwArts(Guangming):
    name, source_id = '光明网 · 文艺', 'gmw_wenyi'
    endpoint = 'https://wenyi.gmw.cn/'


class GmwTravel(Guangming):
    name, source_id = '光明网 · 旅游', 'gmw_travel'
    endpoint = 'https://travel.gmw.cn/'


class GmwLife(Guangming):
    name, source_id = '光明网 · 生活', 'gmw_life'
    endpoint = 'https://life.gmw.cn/'


class GmwSports(Guangming):
    name, source_id = '光明网 · 体育', 'gmw_sports'
    endpoint = 'https://sports.gmw.cn/'
