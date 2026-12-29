import hashlib
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.collectors.base import recent_ranked
from app.services.article_categories import category
from app.agents.wechat import WechatBrief


class ProductCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    group_id: str | None = None
    sku: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=30000)


class ProductUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=30000)
    status: Literal["draft", "active", "archived"]
    expected_description: str
    expected_name: str
    expected_category: str
    expected_status: str


class ProductRead(ProductCreate):
    model_config = ConfigDict(from_attributes=True)
    id: str
    status: str
    created_at: datetime


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=12, max_length=128)


class UserCreate(BaseModel):
    username: str = Field(pattern=r"^[A-Za-z0-9_.-]{3,100}$")
    password: str = Field(min_length=12, max_length=128)
    role: Literal["admin", "product_manager", "creator", "reviewer", "viewer"]


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    username: str
    role: str
    is_active: bool
    created_at: datetime


class UserActiveUpdate(BaseModel):
    is_active: bool


class ProductGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class ProductGroupUpdate(BaseModel):
    group_id: str


class ProductGroupRead(ProductGroupCreate):
    model_config = ConfigDict(from_attributes=True)
    id: str
    created_at: datetime


class ProductGrantCreate(BaseModel):
    user_id: str


class HotspotCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    summary: str = ""
    content_type: Literal["text", "article", "video"]
    source_url: str | None = None
    industry: str = "3C"


class HotspotRead(HotspotCreate):
    model_config = ConfigDict(from_attributes=True)
    id: str
    source_kind: str
    created_at: datetime
    source_item_id: str | None = None
    source_metrics: dict = Field(default_factory=dict)
    collected_at: datetime | None = None
    author: str | None = None
    published_at: datetime | None = None
    cover_url: str | None = None
    tags: list[str] = Field(default_factory=list)

    @computed_field
    @property
    def category(self) -> str:
        return category(self.source_kind, self.title, self.tags, self.source_url, self.industry)

    @computed_field
    @property
    def recent_hot(self) -> bool:
        return (self.content_type == 'article' and self.source_metrics.get('image_count', 0) > 0
                and recent_ranked(self.published_at, self.source_metrics.get('rank'), datetime.now(timezone.utc)))


def article_version(title: str, body: str | None) -> str:
    return hashlib.sha256((title + '\0' + (body or '')).encode()).hexdigest()


class HotspotDetail(HotspotRead):
    body: str | None = None
    image_urls: list[str]
    image_positions: list[int]

    @computed_field
    @property
    def source_version(self) -> str:
        return article_version(self.title, self.body)


class TopicChoice(BaseModel):
    model_config = ConfigDict(extra='forbid')
    source_version: str = Field(pattern='^[0-9a-f]{64}$')
    analysis_id: str | None = Field(default=None, pattern='^[0-9a-f]{32}$')
    index: int = Field(strict=True, ge=0, le=2)


class WorkflowCreate(BaseModel):
    hotspot_id: str
    wechat: WechatBrief | None = None
    topic: TopicChoice | None = None


class WorkflowRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    hotspot_id: str
    status: str
    current_step: str
    created_at: datetime


class AgentEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    sequence: int
    agent_type: str
    event_type: str
    title: str
    summary: str
    created_at: datetime

