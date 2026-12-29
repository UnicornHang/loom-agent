import { useEffect, useRef, useState } from 'react'
import { Alert, App, Button, Checkbox, Input, Modal, Select, Space, Upload } from 'antd'
import { CopyOutlined, UploadOutlined, WechatOutlined } from '@ant-design/icons'
import { api, type Artifact, type WechatPreview } from '../../api'
import './wechat.css'
import WechatSettings from './WechatSettings'

export default function WechatDraft({ article }: { article: Artifact }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button icon={<WechatOutlined />} onClick={() => setOpen(true)}>公众号预览与存稿</Button>
    {open && <Preview article={article} close={() => setOpen(false)} />}
  </>
}

function Preview({ article, close }: { article: Artifact; close: () => void }) {
  const { message } = App.useApp()
  const body = useRef<HTMLDivElement>(null)
  const [info, setInfo] = useState<WechatPreview>()
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [author, setAuthor] = useState('')
  const [source, setSource] = useState(false)
  const [cover, setCover] = useState('')
  const [asset, setAsset] = useState('')
  const text = article.units.map(u => u.text).join('\n\n')
  const [digest, setDigest] = useState(() => Array.from(text.replace(/\s+/g,' ')).slice(0, 80).join(''))
  const photos = article.units.flatMap((u, i) => u.image_asset_id ? [{value: u.image_asset_id, label: '第 ' + (i+1) + ' 段配图'}] : [])
  const imageUrl = (id: string) => '/api/v1/workflows/' + article.workflow_id + '/assets/' + id
  const coverUrl = asset ? imageUrl(asset) : cover
  const saved = info?.status === 'saved'
  const locked = info?.status === 'sending' || info?.status === 'uncertain'
  const canSend = info?.account_id && info.admin && !saved && !locked
  const titleOK = !!article.title.trim() && Array.from(article.title.trim()).length <= 64
  const link = info?.source_url && /^https?:\/\//i.test(info.source_url) ? info.source_url : ''
  useEffect(() => {
    let active = true
    api.wechatPreview(article.id).then(data => { if (active) setInfo(data) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [article.id, refresh])
  async function copy() {
    try {
      if (body.current && window.ClipboardItem && navigator.clipboard?.write) {
        const html = body.current.cloneNode(true) as HTMLElement
        html.querySelectorAll('img').forEach(img => img.remove())
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html.innerHTML], {type:'text/html'}),
          'text/plain': new Blob([text], {type:'text/plain'}),
        })])
      } else await navigator.clipboard.writeText(text)
      void message.success(photos.length ? '正文已复制，配图请在微信编辑器里重新插入' : '正文已复制')
    } catch { void message.warning('浏览器未允许剪贴板访问，可直接选中预览正文复制') }
  }
  function loadCover(file: File) {
    setError(''); setConfirmed(false)
    if (file.size > 3 * 1024 * 1024) { setError('封面不能超过 3 MB'); return false }
    const reader = new FileReader()
    setBusy(true)
    reader.onload = () => { setCover(String(reader.result)); setAsset('') }
    reader.onerror = () => setError('封面读取失败，请换一张图片')
    reader.onloadend = () => setBusy(false)
    reader.readAsDataURL(file)
    return false
  }
  async function send() {
    if (!info || !canSend || !confirmed || !coverUrl || !titleOK || busy) return
    setBusy(true); setError('')
    try {
      await api.sendWechatDraft(article.id, { account_id: info.account_id, title: article.title, author, digest,
        source_url: source ? link : '', cover_base64: cover.split(',')[1] || '', cover_asset_id: asset, confirmed: true })
      setInfo({...info, status:'saved'})
    } catch (e) {
      setError((e as Error).message)
      setConfirmed(false)
      try { setInfo(await api.wechatPreview(article.id)) }
      catch { setInfo({...info, status:'uncertain'}) }
    } finally { setBusy(false) }
  }
  return <Modal open width={900} title={'公众号预览 · v' + article.version} centered onCancel={() => !busy && close()}
    closable={!busy} footer={<Space wrap>
      <Button onClick={close} disabled={busy}>关闭</Button>
      <Button onClick={copy} icon={<CopyOutlined />}>复制正文</Button>
      {canSend && <Button type="primary" disabled={!confirmed || !coverUrl || !titleOK} loading={busy} onClick={send}>存入公众号草稿箱</Button>}
      {(saved || locked || (info && !info.account_id)) && <Button type="primary" href="https://mp.weixin.qq.com/" target="_blank" rel="noopener noreferrer">打开微信公众平台</Button>}
    </Space>}>
    <div className="wx-layout">
      <article className="wx-page" aria-label="手机阅读预览" tabIndex={0}>
        <h2>{article.title}</h2>
        <div className="wx-byline">{author} <span>{info?.account_name || '公众号'}</span></div>
        <div ref={body}>
          {article.units.map(u => <div key={u.id}>
            <p style={{fontSize:16,lineHeight:1.85,margin:'0 0 18px',color:'#262626',whiteSpace:'pre-wrap'}}>{u.text}</p>
            {u.image_asset_id && <img src={imageUrl(u.image_asset_id)} alt={u.image_description || '正文配图'} />}
          </div>)}
        </div>
        {source && link && <a href={link} target="_blank" rel="noreferrer">阅读原文</a>}
      </article>
      <div className="wx-settings">
        <strong>发稿核对 · {article.review_status || '未审核'}</strong>
        {info && <>
          <div>参考素材 · {link ? <a href={link} target="_blank" rel="noreferrer">{info.source_title} ↗</a> : info.source_title}</div>
          {info.new_numbers.length > 0 && <Alert type="warning" title={'原文未出现的数字，请核对 ' + info.new_numbers.join('、')} />}
          {info.repeated_paragraphs.length > 0 && <Alert type="warning" title={'第 ' + info.repeated_paragraphs.join('、') + ' 段与原文重合，请核对引用和授权'} />}
          {info.same_title && <Alert type="warning" title="标题与参考标题相同，请核对是否需要另拟。" />}
          {!!info.matching_phrases?.length && <Alert type="warning" title={'第 ' + info.matching_phrases.join('、') + ' 段含与原文连续重合的 32 字以上片段，请核对引文或重新组织。'} />}
          <small>文字比对无法判定原创性。请核实时间、出处、引语及图文使用权限。</small>
          {info.brief?.category === '家庭争议' && <Alert type="warning" title="请确认当事人和未成年人已匿名，单方说法已注明来源。" />}
          {saved ? <Alert type="success" showIcon title={'此版本已存入 ' + (info.account_name || '公众号') + ' 草稿箱'} description="尚未发布。请到微信后台预览、检查排版并发布。" />
            : locked ? <Alert type="warning" title="此版本已提交，结果待核对" description="请先在微信后台检查草稿箱，避免重复提交。" />
            : !info.admin ? <Alert type="info" title="可复制正文，或请管理员同步公众号草稿。" />
            : !info.account_id ? <>
              <Alert type="info" title="尚未连接公众号" description="可以复制正文到微信后台，或连接公众号后将图文直接存入草稿箱。" />
              <WechatSettings onChange={() => setRefresh(v => v+1)} />
            </>
            : <>
              <strong>目标公众号 · {info.account_name}（{info.account_id}）</strong>
              {!titleOK && <Alert type="warning" title="请返回稿件库，将文章标题改为 1–64 字后保存新版本" />}
              <fieldset disabled={busy} onChange={() => setConfirmed(false)}>
                <Input value={author} maxLength={8} aria-label="作者" placeholder="作者（选填）" onChange={e => setAuthor(e.target.value)} />
                <Input.TextArea aria-label="分享摘要" value={digest} rows={3} maxLength={120} showCount placeholder="分享摘要（选填）" onChange={e => setDigest(e.target.value)} />
                <Space wrap>
                  <Upload showUploadList={false} accept="image/jpeg,image/png,image/webp" disabled={busy} beforeUpload={loadCover}>
                    <Button icon={<UploadOutlined />} disabled={busy}>上传封面</Button>
                  </Upload>
                  {photos.length > 0 && <Select value={asset || undefined} disabled={busy} placeholder="用正文配图" options={photos}
                    onChange={id => { setCover(''); setAsset(id); setConfirmed(false) }} />}
                </Space>
                {coverUrl && <img className="wx-cover" src={coverUrl} alt="封面预览" />}
                <small>需要一张封面。可上传 3 MB 内的 JPG、PNG 或 WebP，封面会写入微信永久素材库。</small>
                {link && <Checkbox checked={source} onChange={e => setSource(e.target.checked)}>将参考链接设为“阅读原文”</Checkbox>}
              </fieldset>
              <Checkbox disabled={busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>已核对事实和授权，同意将文章及图片传到该公众号，仅保存草稿</Checkbox>
            </>}
        </>}
        {!info && !error && <small>正在读取发稿信息…</small>}
        {error && !saved && <Alert type="error" title={error} />}
      </div>
    </div>
  </Modal>
}
