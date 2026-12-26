"""Normalize authorized Xiaohongshu note exports without fetching user-supplied URLs."""
import re
from typing import Annotated, Literal
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

from app.collectors.base import SourceItem, image_url


class NoteImport(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra='forbid')
    title: str = Field(min_length=1, max_length=300)
    source_url: str = Field(max_length=2048)
    body: str = Field(min_length=1, max_length=100000)
    author: str | None = Field(default=None, max_length=150)
    published_at: AwareDatetime | None = None
    tags: list[Annotated[str, Field(min_length=1, max_length=80)]] = Field(default_factory=list, max_length=50)
    image_urls: list[str] = Field(min_length=1, max_length=30)
    metrics: dict[Literal['like', 'favorite', 'reply', 'share'],
                  Annotated[int, Field(strict=True, ge=0, le=10**15)]] = Field(default_factory=dict)

    @field_validator('source_url')
    @classmethod
    def canonical_note(cls, value):
        match = re.fullmatch(r'https://(?:www\.)?xiaohongshu\.com/(?:explore|discovery/item)/([a-fA-F0-9]{24})/?(?:[?#].*)?', value)
        if not match:
            raise ValueError('请填写小红书笔记原始链接（含 24 位笔记 ID）')
        return 'https://www.xiaohongshu.com/explore/' + match[1].lower()

    @field_validator('image_urls')
    @classmethod
    def images(cls, urls):
        clean = [image_url(url, 'xhscdn.com') for url in urls]
        if None in clean:
            raise ValueError('图片地址须来自小红书图片域名 xhscdn.com')
        return list(dict.fromkeys(clean))

    def as_item(self):
        return SourceItem(source_id='xiaohongshu_notes', source_item_id=self.source_url.rsplit('/', 1)[1],
                          content_type='article', cover_url=next(iter(self.image_urls), None),
                          summary=self.body[:240], **self.model_dump())
