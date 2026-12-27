import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefCallback } from 'react'
import { Alert, Button, Empty, Modal, Pagination, Segmented, Select, Spin, Tabs } from 'antd'
import { EditOutlined, ReadOutlined } from '@ant-design/icons'
import ArticleReader, { articlePhotos } from './ArticleReader'
import { api, type Hotspot, type HotspotDetail, type TopicChoice } from '../../api'
import AnalysisPanel from './AnalysisPanel'
import NoteImport from './NoteImport'
import './hotspots.css'
import { boards } from '../sources/boards'

const sources: Record<string, string> = {
  ...boards,
  ifanr_articles: '爱范儿', xiaohongshu_notes: '小红书', manual: '手动导入',
}
const group = (item: Hotspot) => item.source_kind
const pageSize = 12
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
type Actions = { busy: boolean; onCreate?: (id: string, topic?: TopicChoice) => void | Promise<void> }

function kind(item: Hotspot) {
  if (item.content_type === 'video') return '视频'
  if (item.content_type === 'article') return '图文'
  return item.source_kind === 'manual' ? '纯文字' : '热搜话题'
}

function facts(item: Hotspot, expanded = false) {
  const m = item.source_metrics
  const result = []
  if (!expanded && m.rank != null) result.push('采集时第 ' + m.rank + ' 名')
  if (m.view != null) result.push(m.view.toLocaleString() + ' 播放')
  else if (m.hot_value != null) result.push('热度 ' + m.hot_value.toLocaleString())
  if (m.like != null) result.push(m.like.toLocaleString() + ' 赞')
  if (m.image_count) result.push(m.image_count + ' 张配图')
  if (expanded) {
    const labels = { reply: '评论', favorite: '收藏', share: '分享', coin: '投币', danmaku: '弹幕' }
    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      if (m[key] != null) result.push(m[key].toLocaleString() + ' ' + labels[key])
    }
  }
  return result.join(' · ')
}

function SourceLink({ item }: { item: Hotspot }) {
  return item.source_url && /^https?:\/\//i.test(item.source_url)
    ? <a className="work-source-link" href={item.source_url} target="_blank" rel="noopener noreferrer">查看来源</a> : null
}

// One observer per panel. Native lazy loading alone can fetch the entire page in a nested scroller.
function useCoverLoader() {
  const observer = useRef<IntersectionObserver | null>(null)
  return useCallback<RefCallback<HTMLImageElement>>(image => {
    if (!image || image.hasAttribute('src')) return
    if (!('IntersectionObserver' in window)) {
      image.src = image.dataset.src!
      return
    }
    observer.current ??= new IntersectionObserver((entries, loader) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const cover = entry.target as HTMLImageElement
        loader.unobserve(cover)
        cover.src = cover.dataset.src!
      }
    }, { root: image.closest('.hotspot-list'), rootMargin: '480px 0px' })
    const loader = observer.current
    loader.observe(image)
    return () => loader.unobserve(image)
  }, [])
}

// Only replace known public image transformations. Preserve signed URLs and unknown CDNs.
function coverThumbnail(src: string) {
  if (!URL.canParse(src)) return src
  const url = new URL(src)
  if (url.origin === 'https://img.ithome.com' && (!url.search || url.search === '?x-bce-process=image/format,f_auto')) {
    url.search = 'x-bce-process=image/resize,m_fill,w_640,h_360/quality,q_78/format,f_webp'
  } else if (url.origin === 'https://imgpai.thepaper.cn' && (!url.search || url.search === '?x-oss-process=image/resize,w_1024')) {
    url.search = 'x-oss-process=image/resize,m_fill,w_640,h_360/quality,q_78/format,webp'
  } else if (url.origin === 'https://s3.ifanr.com' && !url.search) {
    url.search = 'imageView2/1/w/640/h/360/q/78/format/webp'
  } else return src
  return url.href
}

const Picture = memo(function Picture({ src, observe }: { src: string; observe?: RefCallback<HTMLImageElement> }) {
  const [original, setOriginal] = useState(false)
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="work-unavailable">图片暂不可用</span>
  const url = original ? src : coverThumbnail(src)
  const loader = original ? undefined : observe
  return <img ref={loader} src={loader ? undefined : url} data-src={loader ? url : undefined}
    alt="" width={640} height={360} loading={observe ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
    onError={() => url !== src ? setOriginal(true) : setFailed(true)} />
})

function Detail({ id, close, busy, onCreate }: Actions & { id: string; close: () => void }) {
  const [item, setItem] = useState<HotspotDetail>()
  const [error, setError] = useState('')
  const [mode, setMode] = useState('article')
  const [openedAnalysis, setOpenedAnalysis] = useState(false)
  useEffect(() => {
    let active = true
    api.hotspot(id).then(value => { if (active) setItem(value) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [id])
  const photos = item ? articlePhotos(item) : []
  const canAnalyze = item?.content_type === 'article' && !!onCreate
  return <Modal open centered width={844} className="work-reader" onCancel={close}
    title={<div className="reader-toolbar">
      <span className="reader-source"><ReadOutlined />{item ? sources[group(item)] || kind(item) : '内容详情'}</span>
      {(photos.length > 0 || canAnalyze) && <Segmented aria-label="阅读模式" value={mode} onChange={key => {
        setMode(key)
        if (key === 'analysis') setOpenedAnalysis(true)
      }} options={[
        { label: '图文', value: 'article' },
        ...(photos.length ? [{ label: '图集 ' + photos.length, value: 'gallery' }] : []),
        ...(canAnalyze ? [{ label: 'AI 分析', value: 'analysis' }] : []),
      ]} />}
    </div>}
    footer={<div className="reader-actions">
      {item && <SourceLink item={item} />}
      <span className="reader-buttons">
        <Button onClick={close}>关闭</Button>
        {item && onCreate && <Button type="primary" icon={<EditOutlined />} loading={busy}
          onClick={() => onCreate(id)}>{mode === 'analysis' ? '不选题直接创作' : '开始创作'}</Button>}
      </span>
    </div>}>
    {error ? <Alert type="error" title={error} /> : !item ? <div className="reader-loading"><Spin /></div> :
      <div hidden={mode === 'analysis'}>
        <ArticleReader item={item} photos={photos} gallery={mode === 'gallery'} dateFormat={dateFormat}
          facts={facts(item, true)} />
      </div>}
    {item && onCreate && openedAnalysis && <div hidden={mode !== 'analysis'}>
      <AnalysisPanel item={item} busy={busy} onSelect={choice => onCreate(id, choice)} />
    </div>}
  </Modal>
}

function groupHotspots(hotspots: Hotspot[]) {
  const articles = hotspots.filter(item => item.content_type === 'article' &&
    (item.source_kind === 'manual' || (item.source_metrics.image_count ?? 0) > 0))
  const manual = hotspots.filter(item => item.source_kind === 'manual')
  const hot = articles.filter(item => item.recent_hot).sort((a, b) =>
    (a.source_metrics.rank ?? Infinity) - (b.source_metrics.rank ?? Infinity) ||
    Date.parse(b.published_at!) - Date.parse(a.published_at!))
  return [
    { key: 'hot', label: '近期热门', items: hot },
    ...Object.entries(boards).map(([key, label]) => ({ key, label, items: hot.filter(item => group(item) === key) })),
    { key: 'history', label: '历史图文', items: articles.filter(item => !item.recent_hot &&
      !['manual', 'xiaohongshu_notes'].includes(group(item))) },
    { key: 'xiaohongshu_notes', label: '小红书', items: articles.filter(item => group(item) === 'xiaohongshu_notes') },
    { key: 'manual', label: '手动导入', items: manual },
  ]
}

type FeedActions = Actions & { admin: boolean; onRefresh: () => Promise<void> }

export default function HotspotFeed({ hotspots, busy, onCreate, admin, onRefresh }: FeedActions & { hotspots: Hotspot[] }) {
  const [detail, setDetail] = useState<string>()
  const groups = useMemo(() => groupHotspots(hotspots), [hotspots])
  // Tabs lazily mounts each panel and keeps its current page. Switching only changes visibility.
  const tabs = useMemo(() => groups.map(tab => ({
    key: tab.key,
    label: <span className="hotspot-tab-label">{tab.label}<span className="hotspot-tab-count">{tab.items.length}</span></span>,
    children: <FeedPanel source={tab.key} matching={tab.items} admin={admin} busy={busy}
      onCreate={onCreate} onRefresh={onRefresh} setDetail={setDetail} />,
  })), [groups, admin, busy, onCreate, onRefresh])
  return <section className="hotspot-feed" aria-label="按来源浏览热点">
    <Tabs defaultActiveKey="hot" items={tabs} animated={false} destroyOnHidden={false} />
    {detail && <Detail key={detail} id={detail} close={() => setDetail(undefined)} onCreate={onCreate} busy={busy} />}
  </section>
}

function FeedPanel({ source, matching, busy, onCreate, admin, onRefresh, setDetail }: FeedActions & {
  source: string; matching: Hotspot[]; setDetail: (id: string) => void
}) {
  const [type, setType] = useState('all')
  const [page, setPage] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const observeCover = useCoverLoader()
  const filtered = type === 'all' ? matching : matching.filter(item => kind(item) === type)
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const notes = source === 'xiaohongshu_notes'
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [current, type])
  return <>
    <div className="work-toolbar">
      {source === 'manual' && <Select aria-label="内容类型" value={type} onChange={value => { setType(value); setPage(1) }}
        options={[{ value: 'all', label: '全部类型' }, ...Array.from(new Set(matching.map(kind)), value => ({ value, label: value }))]} />}
      <span>共 {filtered.length} 条</span>
      {admin && notes && <NoteImport onImported={async () => { setType('all'); setPage(1); await onRefresh() }} />}
    </div>
    <div className="hotspot-list" ref={list} role="region" aria-label="图文列表" tabIndex={0}>
      {visible.length ? <div className="hotspot-grid">{visible.map((item, index) => {
        const label = sources[group(item)] || group(item)
        const imported = item.source_kind === 'xiaohongshu_notes'
        return <article className="hotspot-card" key={item.id}>
          {item.cover_url && <button className="work-cover" aria-label={'查看详情 ' + item.title} onClick={() => setDetail(item.id)}>
            <Picture key={item.cover_url} src={item.cover_url} observe={index < 3 ? undefined : observeCover} />
          </button>}
          <div className="card-meta"><span className="pill">{kind(item)}</span>
            <span>{label}{imported ? ' · 导入' : ''}</span></div>
          <h3><button onClick={() => setDetail(item.id)}>{item.title}</button></h3>
          <div className="work-line">{[item.author, facts(item)].filter(Boolean).join(' · ')}</div>
          {item.summary && <p>{item.summary}</p>}
          <div className="work-time">{dateFormat.format(new Date(item.published_at || item.collected_at || item.created_at))}
            {item.published_at ? (item.source_metrics.is_topic ? ' 事件时间' : ' 发布') : item.collected_at ? ' 采集' : ' 添加'}</div>
          <div className="card-bottom"><button type="button" onClick={() => setDetail(item.id)}>详情</button>
            <SourceLink item={item} />
            {onCreate && <button type="button" disabled={busy} onClick={() => onCreate(item.id)}>开始创作 ↗</button>}
          </div>
        </article>
      })}</div> : <div className="hotspot-source-empty"><Empty description={notes
        ? '还没有小红书内容。管理员可导入已获授权的图文笔记。'
        : source === 'manual' ? '点击「添加内容」提交参考素材。'
        : source === 'history' ? '暂无历史图文。'
        : '暂无近 72 小时的上榜图文。管理员可在「采集来源」中立即采集或查看执行记录。'} /></div>}
    </div>
    {filtered.length > pageSize && <div className="hotspot-pagination">
      <Pagination current={current} pageSize={pageSize} total={filtered.length}
        onChange={setPage} showSizeChanger={false} responsive />
    </div>}
  </>
}
