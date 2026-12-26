"""Source adapter boundary for authorized collection integrations."""

from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from urllib.parse import urlsplit
import re

from pydantic import BaseModel, Field


def recent_ranked(published_at: datetime | None, rank: int | None, now: datetime) -> bool:
    if not published_at or type(rank) is not int or rank < 1:
        return False
    # SQLite returns naive UTC values for timezone-aware columns.
    if published_at.tzinfo is None:
        published_at = published_at.replace(tzinfo=timezone.utc)
    return now - timedelta(hours=72) <= published_at <= now


def image_url(value: Any, domain: str) -> str | None:
    """Only allow images on the source's own CDN, with an unambiguous authority."""
    if not isinstance(value, str) or len(value) > 4096 or re.search(r'[\s\\\x00-\x1f]', value):
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    if url.scheme not in ('http', 'https') or not re.fullmatch(r'(?:[a-z0-9-]+\.)*' + re.escape(domain), url.netloc):
        return None
    return url._replace(scheme='https', fragment='').geturl() if url.path else None


class SourceItem(BaseModel):
    source_id: str
    source_item_id: str
    title: str
    source_url: str
    content_type: Literal["text", "article", "video"]
    published_at: datetime | None = None
    summary: str = ""
    metrics: dict[str, int] = Field(default_factory=dict)
    author: str | None = Field(default=None, max_length=150)
    cover_url: str | None = None
    tags: list[str] = Field(default_factory=list, max_length=50)
    body: str | None = Field(default=None, max_length=100000)
    image_urls: list[str] = Field(default_factory=list, max_length=100)
    image_positions: list[int] = Field(default_factory=list, max_length=100)
    rank: int | None = None

    @property
    def is_illustrated_article(self) -> bool:
        return self.content_type == 'article' and bool(self.body and self.body.strip() and self.image_urls)

    @property
    def material_available(self) -> bool:
        return bool(self.body and len(self.body.strip()) >= 20)


class FetchBatch(BaseModel):
    items: list[SourceItem]
    next_cursor: str | None = None
    raw_count: int = 0
    detail_failures: int = 0


class SourceAdapter(ABC):
    source_id: str
    allowed_fields: frozenset[str]

    @abstractmethod
    async def fetch(self, cursor: str | None, since: datetime | None) -> FetchBatch:
        """Read one permitted page, applying source-specific rate limits."""

    @abstractmethod
    def normalize(self, raw: dict[str, Any]) -> SourceItem:
        """Convert allowed provider fields into a source item."""
