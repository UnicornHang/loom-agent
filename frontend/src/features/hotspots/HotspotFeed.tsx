import { useEffect, useState } from 'react'
import { Alert, Button, Card, Empty, Modal, Pagination, Segmented, Select, Spin, Tabs } from 'antd'
import { EditOutlined, ReadOutlined } from '@ant-design/icons'
import ArticleReader, { articlePhotos } from './ArticleReader'
import { api, type Hotspot, type HotspotDetail } from '../../api'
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
type Actions = { busy: boolean; onCreate?: (id: string) => void }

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
    ? <Button type="link" href={item.source_url} target="_blank" rel="noopener noreferrer">查看来源</Button> : null
}

function Picture({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  return failed ? <span className="work-unavailable">图片暂不可用</span>
    : <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

function Detail({ id, close, busy, onCreate }: Actions & { id: string; close: () => void }) {
  const [item, setItem] = useState<HotspotDetail>()
  const [error, setError] = useState('')
  const [mode, setMode] = useState('article')
  useEffect(() => {
    let active = true
    api.hotspot(id).then(value => { if (active) setItem(value) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [id])
  const photos = item ? articlePhotos(item) : []
  return <Modal open centered width={844} className="work-reader" onCancel={close}
    title={<div className="reader-toolbar">
      <span className="reader-source"><ReadOutlined />{item ? sources[group(item)] || kind(item) : '内容详情'}</span>
      {photos.length > 0 && <Segmented aria-label="阅读模式" value={mode} onChange={setMode} options={[
        { label: '图文', value: 'article' },
        { label: '图集 ' + photos.length, value: 'gallery' },
      ]} />}
    </div>}
    footer={<div className="reader-actions">
      {item && <SourceLink item={item} />}
      <span className="reader-buttons">
        <Button onClick={close}>关闭</Button>
        {item && onCreate && <Button type="primary" icon={<EditOutlined />} loading={busy}
          onClick={() => onCreate(id)}>开始创作</Button>}
      </span>
    </div>}>
    {error ? <Alert type="error" title={error} /> : !item ? <div className="reader-loading"><Spin /></div> :
      <ArticleReader item={item} photos={photos} gallery={mode === 'gallery'} dateFormat={dateFormat}
        facts={facts(item, true)} />}
  </Modal>
}

export default function HotspotFeed({ hotspots, busy, onCreate, admin, onRefresh }: Actions & {
  hotspots: Hotspot[]; admin: boolean; onRefresh: () => Promise<void>
}) {
  const [source, setSource] = useState('hot')
  const [type, setType] = useState('all')
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<string>()
  const articles = hotspots.filter(item => item.content_type === 'article' &&
    (item.source_kind === 'manual' || (item.source_metrics.image_count ?? 0) > 0))
  const manual = hotspots.filter(item => item.source_kind === 'manual')
  const hot = articles.filter(item => item.recent_hot).sort((a, b) =>
    (a.source_metrics.rank ?? Infinity) - (b.source_metrics.rank ?? Infinity) ||
    Date.parse(b.published_at!) - Date.parse(a.published_at!))
  const tabs = [
    { key: 'hot', label: '近期热门', items: hot },
    ...Object.entries(boards).map(([key, label]) => ({ key, label, items: hot.filter(item => group(item) === key) })),
    { key: 'history', label: '历史图文', items: articles.filter(item => !item.recent_hot &&
      !['manual', 'xiaohongshu_notes'].includes(group(item))) },
    { key: 'xiaohongshu_notes', label: '小红书', items: articles.filter(item => group(item) === 'xiaohongshu_notes') },
    { key: 'manual', label: '手动导入', items: manual },
  ]
  const matching = tabs.find(tab => tab.key === source)?.items ?? []
  const filtered = matching.filter(item => type === 'all' || kind(item) === type)
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const notes = source === 'xiaohongshu_notes'
  return <section className="hotspot-feed" aria-label="按来源浏览热点">
    <Tabs activeKey={source} onChange={key => { setSource(key); setType('all'); setPage(1) }} items={tabs.map(tab => ({
      key: tab.key,
      label: <span className="hotspot-tab-label">{tab.label}<span className="hotspot-tab-count">{tab.items.length}</span></span>,
    }))} />
    <div className="work-toolbar">
      {source === 'manual' && <Select aria-label="内容类型" value={type} onChange={value => { setType(value); setPage(1) }}
        options={[{ value: 'all', label: '全部类型' }, ...Array.from(new Set(matching.map(kind)), value => ({ value, label: value }))]} />}
      <span>共 {filtered.length} 条</span>
      {admin && notes && <NoteImport onImported={async () => { setType('all'); setPage(1); await onRefresh() }} />}
    </div>
    {visible.length ? <>
      <div className="hotspot-grid">{visible.map(item => {
        const label = sources[group(item)] || group(item)
        const imported = item.source_kind === 'xiaohongshu_notes'
        return <Card className="hotspot-card" key={item.id}>
          {item.cover_url && <button className="work-cover" aria-label={'查看详情 ' + item.title} onClick={() => setDetail(item.id)}>
            <Picture key={item.cover_url} src={item.cover_url} alt="" />
          </button>}
          <div className="card-meta"><span className="pill">{kind(item)}</span>
            <span>{label}{imported ? ' · 导入' : ''}</span></div>
          <h3><button onClick={() => setDetail(item.id)}>{item.title}</button></h3>
          <div className="work-line">{[item.author, facts(item)].filter(Boolean).join(' · ')}</div>
          {item.summary && <p>{item.summary}</p>}
          <div className="work-time">{dateFormat.format(new Date(item.published_at || item.collected_at || item.created_at))}
            {item.published_at ? (item.source_metrics.is_topic ? ' 事件时间' : ' 发布') : item.collected_at ? ' 采集' : ' 添加'}</div>
          <div className="card-bottom"><Button type="link" onClick={() => setDetail(item.id)}>详情</Button>
            <SourceLink item={item} />
            {onCreate && <Button disabled={busy} onClick={() => onCreate(item.id)}>开始创作 ↗</Button>}
          </div>
        </Card>
      })}</div>
      <div className="hotspot-pagination"><Pagination current={current} pageSize={pageSize} total={filtered.length}
        onChange={setPage} showSizeChanger={false} hideOnSinglePage responsive /></div>
    </> : <div className="hotspot-source-empty"><Empty description={notes
      ? '还没有小红书内容。管理员可导入已获授权的图文笔记。'
      : source === 'manual' ? '点击「添加内容」提交参考素材。'
      : source === 'history' ? '暂无历史图文。'
      : '暂无近 72 小时的上榜图文。管理员可在「采集来源」中立即采集或查看执行记录。'} /></div>}
    {detail && <Detail key={detail} id={detail} close={() => setDetail(undefined)} onCreate={onCreate} busy={busy} />}
  </section>
}
