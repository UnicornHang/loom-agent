import { useEffect, useState } from 'react'
import { Alert, App, Button, Image, Input, Modal, Select, Space, Table, Tag } from 'antd'
import { api, type Artifact } from '../../api'
import './contents.css'
import WechatDraft from '../wechat/WechatDraft'

const download = (row: Artifact) => `/api/v1/contents/${row.id}/download`
const group = (row: Artifact) => row.workflow_id + '/' + row.kind
const kind = (row: Artifact) => row.kind === 'storyboard' ? '分镜' : row.kind === 'script' ? '剧本' : '文章'

export default function ContentLibrary({ canEdit }: { canEdit: boolean }) {
  const { message, modal } = App.useApp()
  const [rows, setRows] = useState<Artifact[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<Artifact | null>(null)
  const [draft, setDraft] = useState<Artifact | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  useEffect(() => {
    api.contents().then(setRows).catch(e => setError(e.message)).finally(() => setLoading(false))
  }, [])
  const latest = new Map<string, Artifact>()
  for (const row of rows) {
    if ((latest.get(group(row))?.version ?? -1) < row.version) latest.set(group(row), row)
  }
  const versions = current ? rows.filter(r => group(r) === group(current)).sort((a, b) => b.version - a.version) : []
  const article = draft || current
  const dirty = !!draft && (draft.title !== current?.title || JSON.stringify(draft.units) !== JSON.stringify(current?.units))
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function open(row: Artifact, edit = false) {
    setCurrent(row); setDraft(edit ? row : null); setSaveError('')
  }
  function cancel(close: boolean) {
    if (saving) return
    function discard() { setDraft(null); setSaveError(''); if (close) setCurrent(null) }
    if (!dirty) return discard()
    modal.confirm({ title: '放弃未保存的修改？', okText: '放弃修改', cancelText: '继续编辑', onOk: discard })
  }
  async function save() {
    if (!draft || saving) return
    setSaving(true); setSaveError('')
    try {
      const saved = await api.reviseArticle(draft.id, draft.title, draft.units)
      setRows(prev => [saved, ...prev]); open(saved)
      void message.success('已保存为 v' + saved.version + '，原版本已保留')
    } catch (e) { setSaveError((e as Error).message) }
    finally { setSaving(false) }
  }
  function changeText(index: number, text: string) {
    if (draft) setDraft({ ...draft, units: draft.units.map((unit, i) => i === index ? { ...unit, text } : unit) })
  }
  function insert(index: number) {
    if (!draft) return
    const units = [...draft.units]
    units.splice(index + 1, 0, { id: crypto.randomUUID(), text: '', image_description: '' })
    setDraft({ ...draft, units })
  }
  return <>
    {error && <Alert type="error" title={error} />}
    <Table rowKey="id" loading={loading} dataSource={[...latest.values()]} scroll={{x: 750}} columns={[
      { title: '标题', render: (_, row) => <button className="content-title" onClick={() => open(row)}>{row.title}</button> },
      { title: '版本', width: 70, render: (_, row) => 'v' + row.version },
      { title: '类型', width: 74, render: (_, row) => kind(row) },
      { title: '审核', render: (_, row) => <Tag>{row.review_status || '未审核'}</Tag> },
      { title: '来源', render: (_, row) => row.origin === 'manual' ? '人工编辑' : 'Agent 生成' },
      { title: '操作', width: 220, render: (_, row) => <Space>
        <Button type="link" size="small" onClick={() => open(row)}>查看</Button>
        {canEdit && row.kind === 'article' && <Button size="small" onClick={() => open(row, true)}>编辑</Button>}
        <Button size="small" href={download(row)}>下载</Button>
      </Space> },
    ]} />
    <Modal open={!!article} width={900} centered onCancel={() => cancel(true)} closable={!saving}
      title={draft ? '编辑文章' : article && kind(article) + '详情'}
      footer={draft ? <Space wrap>
        <Button disabled={saving} onClick={() => cancel(false)}>取消编辑</Button>
        <Button type="primary" loading={saving} disabled={!dirty || !draft.title.trim() || draft.units.some(u => !u.text.trim())} onClick={save}>保存新版本</Button>
      </Space> : current && <Space wrap>
        {canEdit && current.kind === 'article' && <WechatDraft key={current.id} article={current} />}
        <Button href={download(current)}>下载此版本</Button>
        {canEdit && current.kind === 'article' && <Button type="primary" onClick={() => open(versions[0], true)}>
          {current.id === versions[0]?.id ? '编辑文章' : '编辑最新版'}
        </Button>}
      </Space>}>
      {article && <div className="content-reader" key={article.id}>
        <Space wrap className="content-meta">
          {draft ? <span>基于 v{draft.version} 编辑，保存后需重新审核</span> :
            <Select aria-label="选择历史版本" value={article.id} style={{width:210}} onChange={id => open(versions.find(v => v.id === id)!)}
              options={versions.map(v => ({value:v.id, label:'v' + v.version + ' · ' + new Date(v.created_at).toLocaleString()}))} />}
          <span>{article.units.length} 段 · {article.units.reduce((n,u) => n + u.text.replace(/\s/g,'').length, 0)} 字</span>
          {!draft && <Tag>{article.review_status || '未审核'}</Tag>}
        </Space>
        {saveError && <Alert type="error" title={saveError} />}
        {draft ? <Input size="large" aria-label="文章标题" placeholder="文章标题" disabled={saving} value={draft.title} maxLength={300} onChange={e => setDraft({...draft,title:e.target.value})} /> : <h2>{article.title}</h2>}
        {article.units.map((unit,i) => <section key={unit.id}>
          {draft ? <>
            <div className="content-tools">
              <span>第 {i + 1} 段</span>
              <Button size="small" type="link" disabled={saving || draft.units.length >= 100} onClick={() => insert(i)}>下方插入</Button>
              <Button size="small" type="text" danger disabled={saving || draft.units.length === 1} onClick={() => setDraft({...draft,units:draft.units.filter(u => u.id !== unit.id)})}>删除{unit.image_asset_id ? '段落及配图' : ''}</Button>
            </div>
            <Input.TextArea aria-label={'第 ' + (i+1) + ' 段正文'} placeholder="填写段落正文" autoSize={{minRows:2,maxRows:12}} disabled={saving} value={unit.text} maxLength={20000} onChange={e => changeText(i,e.target.value)} />
          </> : <p>{unit.text}</p>}
          {unit.image_asset_id && <Image src={`/api/v1/workflows/${article.workflow_id}/assets/${unit.image_asset_id}`} alt={unit.image_description || '文章配图'} />}
          {unit.image_description && <div className="content-meta">{unit.image_description}</div>}
          {article.kind !== 'article' && <div className="content-meta">{[unit.shot_size,unit.camera_movement,unit.composition,unit.duration_seconds && unit.duration_seconds + ' 秒'].filter(Boolean).join(' · ')}</div>}
        </section>)}
      </div>}
    </Modal>
  </>
}
