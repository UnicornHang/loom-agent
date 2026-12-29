import { useEffect, useRef, useState } from 'react'
import { Alert, Checkbox, Modal, Spin } from 'antd'
import { api, type HotspotDetail, type WechatBrief } from '../../api'
import { WritingBrief } from '../wechat/WritingBrief'

export type WriteChoice = { id: string; mode: WechatBrief['mode'] }

export default function WriteArticle({ choice, close, onWritten }: {
  choice: WriteChoice; close: () => void; onWritten: (id:string) => Promise<void>
}) {
  const [article, setArticle] = useState<HotspotDetail>()
  const [brief, setBrief] = useState<WechatBrief>({category:'', angle:'', mode:choice.mode})
  const [rights, setRights] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = useRef(crypto.randomUUID())
  useEffect(() => {
    let active = true
    api.hotspot(choice.id).then(row => {
      if (!active) return
      setArticle(row)
      setBrief({category:row.category, mode:choice.mode, angle:''})
    }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [choice.id, choice.mode])
  async function start() {
    if (!article || busy || !rights || !brief.category.trim()) return
    setError(''); setBusy(true)
    try {
      const workflow = await api.writeArticle(article.id, article.source_version, brief, key.current)
      await onWritten(workflow.id)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <Modal open centered width={680} title="创作公众号文章" closable={!busy} onCancel={() => !busy && close()}
    cancelText="取消" okText="确认并生成一篇" confirmLoading={busy} onOk={start}
    okButtonProps={{ disabled: !article || !rights || !brief.category.trim() || (article.body?.trim().length ?? 0) < 20 }}>
    {article ? <>
      <h3>{article.title}</h3>
      <div className="write-reference" tabIndex={0} aria-label="参考原文">{article.body}</div>
      <div className="work-line">{article.published_at && new Date(article.published_at).toLocaleDateString('zh-CN', {timeZone:'Asia/Shanghai'}) + ' 发布 · '}{article.body?.length || 0} 字 · 只使用文字，原文图片不会带入稿件</div>
      {!busy && <WritingBrief value={brief} onChange={setBrief} />}
      <Checkbox disabled={busy} checked={rights} onChange={e => setRights(e.target.checked)}>
        我有权使用该素材，同意将参考标题、发布日期（如有）、正文和写作要求发送给文章创作主模型并按用量计费
      </Checkbox>
      <p className="work-line">生成后可对照原文编辑、配图和审稿。不会自动发送到公众号。</p>
    </> : !error && <Spin />}
    {error && <Alert type="error" title={error} />}
  </Modal>
}
