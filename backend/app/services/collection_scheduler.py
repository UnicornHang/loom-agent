"""Schedule public rankings and publisher sections with separate eligibility rules."""
from datetime import timedelta, timezone
import asyncio
from sqlalchemy import select
from app.models import SourceConfiguration, CollectionRun, Hotspot, utcnow
from app.collectors.douyin_hot import CollectionError
from app.services.locks import tenant_lock
from app.collectors.registry import ADAPTERS, SECTIONS
from app.collectors.base import SourceItem, recent_ranked


def save_items(db, tenant_id: str, kind: str, items: list[SourceItem]):
    """The caller holds the tenant ingestion lock until commit."""
    now = utcnow()
    if kind in SECTIONS:
        eligible = [item for item in items if SECTIONS[kind].accepts(item, now)]
    else:
        eligible = [item for item in items if item.is_illustrated_article and
                    (kind == 'xiaohongshu_notes' or recent_ranked(item.published_at, item.rank, now))]
    by_id = {item.source_item_id: item for item in eligible}
    existing = {row.source_item_id: row for row in db.scalars(select(Hotspot).where(
        Hotspot.tenant_id == tenant_id, Hotspot.source_kind == kind,
        Hotspot.source_item_id.in_(by_id.keys())))}
    for key, item in by_id.items():
        if item.source_id != kind:
            raise CollectionError('采集结果与来源不匹配。')
        row = existing.get(key)
        if row is None:
            row = Hotspot(tenant_id=tenant_id, source_kind=kind, source_item_id=key, industry='通用')
            db.add(row)
        row.title = item.title
        row.summary = item.summary
        row.source_url = item.source_url
        row.content_type = item.content_type
        row.collected_at = now
        row.author = item.author
        row.published_at = item.published_at
        row.tags = item.tags
        row.cover_url = item.cover_url
        row.body = item.body
        row.image_urls = item.image_urls
        row.image_positions = item.image_positions
        row.source_metrics = {**item.metrics, 'rank': item.rank, 'material_available': item.material_available,
                              'is_topic': item.content_type == 'text', 'image_count': len(item.image_urls)}
    return {'valid': len(by_id), 'inserted': len(by_id) - len(existing), 'updated': len(existing),
            'filtered': len(items) - len(eligible),
            'with_body': sum(bool(i.body) for i in by_id.values()),
            'with_cover': sum(bool(i.cover_url) for i in by_id.values()),
            'images': sum(len(i.image_urls) for i in by_id.values())}

def preflight(db, source, trigger):
    db.refresh(source, with_for_update=True)
    if source.adapter not in ADAPTERS:
        row = CollectionRun(source_id=source.id, source_revision=source.revision, trigger=trigger,
                            status='blocked', summary='该来源已停用，未发起请求。')
        db.add(row)
        db.flush()
        return row
    pending = db.scalar(select(CollectionRun).where(CollectionRun.source_id == source.id, CollectionRun.status.in_(['queued', 'running'])).order_by(CollectionRun.created_at.desc()).limit(1))
    if pending:
        created = pending.created_at.replace(tzinfo=timezone.utc) if pending.created_at.tzinfo is None else pending.created_at
        if utcnow() - created < timedelta(minutes=5): return pending
        pending.status = 'failed'; pending.summary = '任务超过执行窗口，已停止等待；可重新发起采集。'
    row = CollectionRun(source_id=source.id, source_revision=source.revision, trigger=trigger, status='queued',
        summary='采集任务已入队，等待后台读取图文来源。', snapshot={'adapter': source.adapter, 'tenant_id': source.tenant_id})
    db.add(row)
    db.flush()
    return row


def execute_collection(run_id, session_factory, adapter_factory=None):
    with session_factory() as db:
        run = db.get(CollectionRun, run_id)
        if not run or run.status not in ('queued', 'running'): return
        source = db.get(SourceConfiguration, run.source_id)
        if not source or source.revision != run.source_revision or (run.trigger == 'scheduled' and not source.enabled):
            run.status = 'stale'; run.summary = '来源配置已变化或定时来源已停用，本轮未提交数据。'; db.commit(); return
        if source.adapter not in ADAPTERS or run.snapshot.get('adapter') != source.adapter:
            run.status = 'blocked'; run.summary = '当前只采集图文文章，任务来源不可用。'; db.commit(); return
        run.status = 'running'; run.summary = '正在读取来源内容。'; db.commit()
        try:
            batch = asyncio.run((adapter_factory or ADAPTERS[source.adapter])().fetch(None, None))
            # Only ingestion is serialized; no external request holds this database lock.
            tenant_lock(db, source.tenant_id, 'public-board-ingestion')
            db.refresh(run, with_for_update=True); db.refresh(source)
            if run.status != 'running': db.rollback(); return
            if source.revision != run.source_revision or (run.trigger == 'scheduled' and not source.enabled):
                run.status = 'stale'; run.summary = '采集期间来源配置发生变化，结果未入库。'; db.commit(); return
            counts = save_items(db, source.tenant_id, source.adapter, batch.items)
            run.counts = {'received': batch.raw_count, **counts, 'detail_failures': batch.detail_failures,
                          'filtered': batch.raw_count - counts['valid'] - batch.detail_failures}
            run.status = 'succeeded' if counts['valid'] else 'empty'
            run.summary = ('读取 {received} 条，收录 {valid} 篇，新增 {inserted} 篇，更新 {updated} 篇。'
                           '过滤 {filtered} 条，详情失败 {detail_failures} 条。').format(**run.counts)
            db.commit()
        except Exception as error:
            db.rollback()
            run = db.get(CollectionRun, run_id)
            db.refresh(run, with_for_update=True)
            if run.status not in ('queued', 'running'): db.rollback(); return
            run.status = 'blocked' if isinstance(error, CollectionError) and error.blocked else 'failed'
            run.summary = str(error) if isinstance(error, CollectionError) else '采集或入库失败，请稍后重试；未使用占位数据。'
            db.commit()

def enable_sections(db, tenant_id):
    """Install missing subscriptions only. Never reactivate a deliberately paused section."""
    tenant_lock(db, tenant_id, 'section-subscriptions')
    existing = set(db.scalars(select(SourceConfiguration.adapter).where(SourceConfiguration.tenant_id == tenant_id)))
    added = []
    for key, adapter in SECTIONS.items():
        if key in existing:
            continue
        db.add(SourceConfiguration(tenant_id=tenant_id, adapter=key, name=adapter.name,
                                   industry='通用', keywords=[], enabled=True, interval_minutes=adapter.interval))
        added.append(key)
    db.flush()
    return added


def dispatch_due(db):
    now = utcnow()
    sources = db.scalars(select(SourceConfiguration).where(
        SourceConfiguration.enabled.is_(True), SourceConfiguration.adapter.in_(ADAPTERS.keys()),
        SourceConfiguration.next_run_at <= now).with_for_update(skip_locked=True).limit(50)).all()
    for source in sources:
        preflight(db, source, 'scheduled')
        source.next_run_at = now + timedelta(minutes=source.interval_minutes)
    db.commit()
    return len(sources)
