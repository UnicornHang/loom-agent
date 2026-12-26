import { Fragment, useState } from 'react'
import { Image } from 'antd'
import { ClockCircleOutlined, ExpandOutlined, PictureOutlined } from '@ant-design/icons'
import type { HotspotDetail } from '../../api'
import './reader.css'

export function articlePhotos(item: HotspotDetail) {
  const images = new Set(item.image_urls)
  if (item.cover_url && !images.has(item.cover_url)) return [item.cover_url, ...images]
  return [...images]
}

function photoGroups(item: HotspotDetail, photos: string[], paragraphs: number) {
  const groups = new Map<number, number[]>()
  const positions = item.image_positions ?? []
  const coverOffset = photos.length - item.image_urls.length
  const positioned = !!item.body && coverOffset >= 0 && positions.length === item.image_urls.length &&
    positions.every((pos, i) => Number.isInteger(pos) && pos >= 0 && pos <= paragraphs && (!i || pos >= positions[i - 1]))
  photos.forEach((_, index) => {
    // Older articles have no paragraph mapping. Keep their album separate from the text.
    const fallback = index === 0 && paragraphs > 1 ? 0 : paragraphs
    const after = positioned ? (positions[index - coverOffset] ?? 0) : fallback
    const group = groups.get(after) ?? []
    group.push(index)
    groups.set(after, group)
  })
  return groups
}

function ReaderPhoto({ src, index, total, title, onPreview }: {
  src: string; index: number; total: number; title: string; onPreview: (index: number) => void
}) {
  const [failed, setFailed] = useState(false)
  return <figure className="reader-photo">
    {failed ? <div className="reader-missing"><PictureOutlined />第 {index + 1} 张图片暂不可用</div> :
      <button type="button" className="reader-open" aria-label={'放大查看第 ' + (index + 1) + ' 张配图'}
        onClick={() => onPreview(index)}>
        <img src={src} alt={title + ' · 配图 ' + (index + 1)} loading="lazy" decoding="async"
          referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        <ExpandOutlined />
      </button>}
    {!failed && total > 1 && <figcaption>{index + 1} / {total}</figcaption>}
  </figure>
}

type ReaderProps = {
  item: HotspotDetail
  photos: string[]
  gallery: boolean
  dateFormat: Intl.DateTimeFormat
  facts: string
}

export default function ArticleReader({ item, photos, gallery, dateFormat, facts }: ReaderProps) {
  const [preview, setPreview] = useState<number | null>(null)
  const text = item.body || item.summary || '暂无文字内容，可前往来源查看。'
  const paragraphs = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean)
  const groups = photoGroups(item, photos, paragraphs.length)
  const photo = (i: number) => <ReaderPhoto key={photos[i]} src={photos[i]} index={i} total={photos.length}
    title={item.title} onPreview={setPreview} />
  function inlinePhotos(after: number) {
    const group = groups.get(after)
    if (!group) return null
    if (group.length === 1) return photo(group[0])
    return <div className="reader-sequence">{group.map(photo)}</div>
  }
  const date = item.published_at || item.created_at
  const rank = item.source_metrics.rank
  return <>
    <section className="reader-scroll" hidden={gallery} tabIndex={0} aria-label="文章阅读">
      <article className="reader-article">
        <header className="reader-heading">
          <h2>{item.title}</h2>
          <div className="reader-byline">
            {item.author && <strong>{item.author}</strong>}
            <time dateTime={date}><ClockCircleOutlined />{dateFormat.format(new Date(date))}
              {item.published_at ? (item.source_metrics.is_topic ? ' 事件时间' : ' 发布') : ' 添加'}</time>
            {rank != null && <span className="reader-rank">采集时第 {rank} 名</span>}
          </div>
        </header>
        <div className="reader-copy">
          {!item.body && <h3>{item.content_type === 'video' ? '视频简介' : '内容摘要'}</h3>}
          {inlinePhotos(0)}
          {paragraphs.map((paragraph, i) => <Fragment key={i}>
            <p>{paragraph}</p>
            {inlinePhotos(i + 1)}
          </Fragment>)}
        </div>
        <footer className="reader-notes">
          {item.tags.length > 0 && <div className="reader-tags">{item.tags.map(tag => <span key={tag}># {tag}</span>)}</div>}
          {facts && <div>{facts}</div>}
          {item.collected_at && <div>采集于 {dateFormat.format(new Date(item.collected_at))}</div>}
          {item.source_kind !== 'manual' && <div>{item.body
            ? '开始创作后可核对并编辑正文，确认使用权限后继续。'
            : '开始创作后需补充参考素材。'}</div>}
        </footer>
      </article>
    </section>
    {gallery && <section className="reader-scroll" aria-label="文章图集" tabIndex={0}>
      <div className="reader-album">{photos.map((_, i) => photo(i))}</div>
    </section>}
    {/* Use the viewer only for zoom. Individual Ant images eagerly probe every URL on mount. */}
    {photos.length > 0 && <Image.PreviewGroup
      items={photos.map((src, i) => ({ src, referrerPolicy: 'no-referrer', alt: item.title + ' · 配图 ' + (i + 1) }))}
      preview={{ open: preview !== null, current: preview ?? 0, onChange: setPreview,
        onOpenChange: open => { if (!open) setPreview(null) } }} />}
  </>
}
