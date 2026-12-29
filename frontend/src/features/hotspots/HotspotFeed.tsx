import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefCallback } from 'react'
import { Alert, Button, Empty, Input, Modal, Pagination, Segmented, Select, Spin, Tabs } from 'antd'
import { EditOutlined, ReadOutlined } from '@ant-design/icons'
import ArticleReader, { articlePhotos } from './ArticleReader'
import { api, type Hotspot, type HotspotDetail, type TopicChoice } from '../../api'
import AnalysisPanel from './AnalysisPanel'
import NoteImport from './NoteImport'
import './hotspots.css'
import { boards } from '../sources/boards'
import { categories } from '../wechat/WritingBrief'
import WriteArticle, { type WriteChoice } from './WriteArticle'

const sources: Record<string, string> = {
  ...boards,
  ifanr_articles: '爱范儿', xiaohongshu_notes: '小红书', manual: '手动导入',
}
const group = (item: Hotspot) => item.source_kind
const pageSize = 12
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
type Actions = { busy: boolean; onCreate?: (id: string, topic?: TopicChoice) => void | Promise<void>; write?: (choice: WriteChoice) => void }

function WriteButtons({item, write, busy}: {item:Hotspot; write:Actions['write']; busy:boolean}) {
  if (!write || item.content_type !== 'article' || !item.source_metrics.material_available) return null
  return <span className="write-actions">
    <button type="button" disabled={busy} onClick={() => write({id:item.id, mode:'rewrite'})}>改写</button>
    <button type="button" disabled={busy} onClick={() => write({id:item.id, mode:'structure'})}>仿写</button>
  </span>
}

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

function Detail({ id, close, busy, onCreate, write }: Actions & { id: string; close: () => void }) {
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
        {item && <WriteButtons item={item} write={write} busy={busy} />}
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

function uniqueArticles(articles: Hotspot[]) {
  const byUrl = new Map<string, Hotspot>()
  const headlines = new Set<string>()
  for (const item of articles) {
    if (item.source_kind === 'cnwomen_family') {
      const issue = item.published_at + ' ' + item.title
      if (headlines.has(issue)) continue
      headlines.add(issue)
    }
    const key = item.source_url || item.id
    const previous = byUrl.get(key)
    // Prefer a dedicated section when the same article is also on the homepage.
    if (!previous || previous.source_kind === 'cnwomen_home') byUrl.set(key, item)
  }
  return Array.from(byUrl.values())
}

function groupHotspots(hotspots: Hotspot[]) {
  const articles = hotspots.filter(item => item.content_type === 'article' && item.source_kind !== 'manual' &&
    item.source_kind !== 'xiaohongshu_notes' && (item.source_metrics.material_available || (item.source_metrics.image_count ?? 0) > 0))
    .sort((a,b) => Date.parse(b.published_at || b.created_at) - Date.parse(a.published_at || a.created_at))
  const all = uniqueArticles(articles)
  const manual = hotspots.filter(item => item.source_kind === 'manual')
  const hot = articles.filter(item => item.recent_hot).sort((a, b) =>
    (a.source_metrics.rank ?? Infinity) - (b.source_metrics.rank ?? Infinity) ||
    Date.parse(b.published_at!) - Date.parse(a.published_at!))
  return [
    { key: 'all', label: '全部文章', items: all, originals: articles },
    { key: 'hot', label: '近期热门', items: hot },
    { key: 'history', label: '历史素材', items: all.filter(isHistory), originals: articles.filter(isHistory) },
    { key: 'xiaohongshu_notes', label: '小红书', items: hotspots.filter(item => group(item) === 'xiaohongshu_notes') },
    { key: 'manual', label: '手动导入', items: manual },
  ]
}

function isHistory(item:Hotspot) {
  return !item.published_at || Date.now() - Date.parse(item.published_at) > 72 * 3600 * 1000
}

type FeedActions = Actions & { admin: boolean; onRefresh: () => Promise<void> }

export default function HotspotFeed({ hotspots, busy, onCreate, admin, onRefresh, onWritten }: FeedActions & { hotspots: Hotspot[]; onWritten: (id:string) => Promise<void> }) {
  const [detail, setDetail] = useState<string>()
  const [choice, setChoice] = useState<WriteChoice>()
  const write = onCreate ? setChoice : undefined
  const groups = useMemo(() => groupHotspots(hotspots), [hotspots])
  // Tabs lazily mounts each panel and keeps its current page. Switching only changes visibility.
  const tabs = useMemo(() => groups.map(tab => ({
    key: tab.key,
    label: <span className="hotspot-tab-label">{tab.label}<span className="hotspot-tab-count">{tab.items.length}</span></span>,
    children: <FeedPanel source={tab.key} matching={tab.items} originals={tab.originals} admin={admin} busy={busy}
      onCreate={onCreate} write={write} onRefresh={onRefresh} setDetail={setDetail} />,
  })), [groups, admin, busy, onCreate, onRefresh, write])
  return <section className="hotspot-feed" aria-label="按题材和来源浏览文章">
    <Tabs defaultActiveKey="all" items={tabs} animated={false} destroyOnHidden={false} />
    {detail && <Detail key={detail} id={detail} close={() => setDetail(undefined)} onCreate={onCreate} write={write} busy={busy} />}
    {choice && <WriteArticle choice={choice} close={() => setChoice(undefined)} onWritten={onWritten} />}
  </section>
}

function FeedPanel({ source, matching, originals = matching, busy, onCreate, write, admin, onRefresh, setDetail }: FeedActions & {
  source: string; matching: Hotspot[]; originals?: Hotspot[]; setDetail: (id: string) => void
}) {
  const [type, setType] = useState('all')
  const [category, setCategory] = useState('')
  const [publisher, setPublisher] = useState<string>()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const observeCover = useCoverLoader()
  const inSource = publisher ? uniqueArticles(originals.filter(item => item.source_kind === publisher)) : matching
  const choices = inSource.filter(item =>
    (type === 'all' || kind(item) === type) &&
    [item.title, item.summary, item.author, ...item.tags].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const counts = new Map<string,number>()
  for (const item of choices) counts.set(item.category, (counts.get(item.category) || 0) + 1)
  const labels = [...new Set([...categories, ...counts.keys(), category])].filter(key => key && (counts.has(key) || category === key))
  const filtered = category ? choices.filter(item => item.category === category) : choices
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const notes = source === 'xiaohongshu_notes'
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [current, type, category, publisher, search])
  return <>
    <div className="work-toolbar">
      {!notes && source !== 'manual' && <Select aria-label="按来源筛选" allowClear value={publisher} placeholder="全部来源"
        onChange={key => { setPublisher(key); setPage(1); setCategory('') }}
        options={Array.from(new Set(originals.map(group)), value => ({value,label:sources[value] || value}))} />}
      <Input.Search allowClear placeholder="搜索标题、摘要、作者" aria-label="搜索文章" value={search}
        onChange={e => { setSearch(e.target.value); setPage(1) }} />
      {source === 'manual' && <Select aria-label="内容类型" value={type} onChange={value => { setType(value); setPage(1) }}
        options={[{ value: 'all', label: '全部类型' }, ...Array.from(new Set(matching.map(kind)), value => ({ value, label: value }))]} />}
      <span>共 {filtered.length} 条</span>
      {admin && notes && <NoteImport onImported={async () => { setType('all'); setPage(1); await onRefresh() }} />}
    </div>
    {source !== 'manual' && !notes && <div className="article-topics" role="group" aria-label="按题材筛选">
      {['', ...labels].map(label => <button type="button" key={label} aria-pressed={category === label}
        onClick={() => { setCategory(label); setPage(1) }}>{label || '全部题材'} <span>{label ? counts.get(label) || 0 : choices.length}</span></button>)}
    </div>}
    <div className="hotspot-list" ref={list} role="region" aria-label="图文列表" tabIndex={0}>
      {visible.length ? <div className="hotspot-grid">{visible.map((item, index) => {
        const label = sources[group(item)] || group(item)
        const imported = item.source_kind === 'xiaohongshu_notes'
        return <article className="hotspot-card" key={item.id}>
          {item.cover_url && <button className="work-cover" aria-label={'查看详情 ' + item.title} onClick={() => setDetail(item.id)}>
            <Picture key={item.cover_url} src={item.cover_url} observe={index < 3 ? undefined : observeCover} />
          </button>}
          <div className="card-meta"><span className="pill">{source === 'manual' || notes ? kind(item) : item.category}</span>
            <span>{label}{imported ? ' · 导入' : ''}</span></div>
          <h3><button onClick={() => setDetail(item.id)}>{item.title}</button></h3>
          <div className="work-line">{[item.author, facts(item)].filter(Boolean).join(' · ')}</div>
          {item.summary && <p>{item.summary}</p>}
          <div className="work-time">{dateFormat.format(new Date(item.published_at || item.collected_at || item.created_at))}
            {item.published_at ? (item.source_metrics.is_topic ? ' 事件时间' : ' 发布') : item.collected_at ? ' 采集' : ' 添加'}
            {item.published_at && isHistory(item) && <span> · 历史素材</span>}</div>
          <div className="card-bottom"><button type="button" onClick={() => setDetail(item.id)}>详情</button>
            <SourceLink item={item} />
            <WriteButtons item={item} write={write} busy={busy} />
            {onCreate && !item.source_metrics.material_available && <button type="button" disabled={busy} onClick={() => onCreate(item.id)}>开始创作 ↗</button>}
          </div>
        </article>
      })}</div> : <div className="hotspot-source-empty"><Empty description={search || category || publisher ? '没有匹配的文章，请调整筛选条件。' : notes
        ? '还没有小红书内容。管理员可导入已获授权的图文笔记。'
        : source === 'manual' ? '点击「添加内容」提交参考素材。'
        : source === 'history' ? '暂无历史素材。'
        : source === 'all' ? '暂无文章，请在采集来源中启用栏目或立即采集。'
        : '暂无近 72 小时的上榜图文。管理员可在「采集来源」中立即采集或查看执行记录。'} /></div>}
    </div>
    {filtered.length > pageSize && <div className="hotspot-pagination">
      <Pagination current={current} pageSize={pageSize} total={filtered.length}
        onChange={setPage} showSizeChanger={false} responsive />
    </div>}
  </>
}
