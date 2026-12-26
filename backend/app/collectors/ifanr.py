"""Read the publisher's RSS content directly. No follow-up requests to embedded URLs."""
from datetime import timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
import re
from xml.etree import ElementTree

from app.collectors.base import SourceItem, image_url
from app.collectors.douyin_hot import CollectionError
from app.collectors.public_boards import PublicBoardAdapter


class ArticleText(HTMLParser):
    def __init__(self, image_domain='s3.ifanr.com', container_id=None):
        super().__init__()
        self.image_domain = image_domain
        self.container_id = container_id
        self.depth = 0
        self.parts: list[str | None] = []
        self.images = {}
        self.image_positions: list[int] = []
        self.hidden = 0
        self.has_video = False

    def handle_starttag(self, tag, attrs):
        if self.container_id:
            if tag == 'div' and (self.depth or dict(attrs).get('id') == self.container_id):
                self.depth += 1
            if not self.depth:
                return
        if tag in ('style', 'script', 'noscript'):
            self.hidden += 1
        elif not self.hidden and tag in ('video', 'iframe', 'embed'):
            self.has_video = True
        elif not self.hidden and tag == 'img':
            attributes = dict(attrs)
            url = attributes.get('data-original') or attributes.get('data-src') or attributes.get('src') or ''
            src = image_url('https:' + url if url.startswith('//') else url, self.image_domain)
            if src == 'https://img.ithome.com/images/v2/t.png':
                return
            if src and src not in self.images and len(self.images) < 100:
                self.images[src] = None
                self.parts.append(None)
        elif not self.hidden and tag in ('br', 'p', 'li', 'div', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'tr'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if self.container_id:
            if not self.depth:
                return
            if tag == 'div':
                self.depth -= 1
        if tag in ('style', 'script', 'noscript'):
            self.hidden = max(0, self.hidden - 1)
        elif tag in ('p', 'div', 'li', 'h1', 'h2', 'h3', 'h4'):
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.hidden and (not self.container_id or self.depth):
            self.parts.append(data)

    def extract(self, markup):
        self.feed(markup)
        self.close()
        # A marker separates text runs without putting URLs or markup in the workflow material.
        paragraphs = []
        run = []
        for part in self.parts:
            if part is not None:
                run.append(part)
                continue
            paragraphs.extend(line.strip() for line in ''.join(run).splitlines() if line.strip())
            run.clear()
            self.image_positions.append(len(paragraphs))
        paragraphs.extend(line.strip() for line in ''.join(run).splitlines() if line.strip())
        return '\n'.join(paragraphs)


class IfanrAdapter(PublicBoardAdapter):
    source_id = 'ifanr_articles'
    endpoint = 'https://www.ifanr.com/feed'
    referer = 'https://www.ifanr.com/'
    accept = 'application/rss+xml, application/xml, text/xml'
    ranked = False
    allowed_fields = frozenset({'title', 'link', 'creator', 'category', 'pubDate', 'image', 'encoded', 'description'})

    def parse_rows(self, body):
        try:
            xml = body.decode('utf-8-sig')
            if '<!DOCTYPE' in xml or '<!ENTITY' in xml:
                raise CollectionError('订阅源包含不受支持的 XML 声明。')
            root = ElementTree.fromstring(xml)
        except (ElementTree.ParseError, UnicodeError):
            raise CollectionError('图文订阅源无法解析。') from None
        channel = root.find('channel')
        if root.tag != 'rss' or channel is None:
            raise CollectionError('图文订阅源格式变化。')
        return [{'item': item} for item in channel.findall('item')]

    def normalize(self, raw):
        item = raw['item']
        link = (item.findtext('link') or '').strip().split('?')[0].rstrip('/')
        match = re.fullmatch(r'https://www\.ifanr\.com/([0-9]{1,20})', link)
        title = (item.findtext('title') or '').strip()
        if not match or not title:
            raise ValueError('无效文章链接或标题')
        parser = ArticleText()
        body = parser.extract(item.findtext('{http://purl.org/rss/1.0/modules/content/}encoded') or '')
        summary = ArticleText().extract(item.findtext('description') or '')
        if not body and not summary:
            raise ValueError('文章内容缺失')
        images = list(parser.images)
        cover = image_url(item.findtext('image'), 's3.ifanr.com')
        try:
            published = parsedate_to_datetime(item.findtext('pubDate') or '')
            published = published.astimezone(timezone.utc) if published.tzinfo else None
        except (ValueError, TypeError, OverflowError):
            published = None
        tags = list(dict.fromkeys(t.text.strip()[:80] for t in item.iterfind('category') if t.text and t.text.strip()))
        video = parser.has_video or any(
            enclosure.get('type', '').lower().startswith('video/') for enclosure in item.findall('enclosure')
        )
        return SourceItem(source_id=self.source_id, source_item_id=match[1], title=title[:300],
                          source_url=link, content_type='video' if video else 'article', published_at=published,
                          author=(item.findtext('{http://purl.org/dc/elements/1.1/}creator') or '').strip()[:150] or None,
                          tags=tags[:50], summary=(summary or body)[:300], body=body or None,
                          cover_url=cover or (images[0] if images else None), image_urls=images,
                          image_positions=parser.image_positions)
