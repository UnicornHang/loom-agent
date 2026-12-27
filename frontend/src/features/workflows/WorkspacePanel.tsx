import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Checkbox, Empty, Input, InputNumber, Modal, Select, Space, Typography, Timeline, Upload, Image } from 'antd'
import { api, type Workspace, type Artifact, type Product, type AgentRun, type Recommendation } from '../../api'
import ProductionLine from './ProductionLine'

function lineProgress(state: Workspace, running?: AgentRun) {
  const { step, product_id } = state
  const station = step === 'completed' ? 3 : running ? 2 : step === 'material_review' ? 0 : step === 'product_selection' ? 1 : 2
  const labels: Record<string, string> = {
    material_review: '待确认素材',
    product_selection: '待选择产品',
    drafting: state.content_type === 'video' ? '剧本创作与确认' : '创作与确认',
    storyboarding: '分镜设计与确认',
    completed: '成果已保存',
  }
  const label = running && step !== 'completed'
    ? (running.status === 'queued' ? '任务排队中' : 'AI 正在执行')
    : labels[step] ?? '创作详情'
  return { station, label, phase: running ? 'running-' + running.id : step, running: !!running, skippedProduct: station >= 2 && !product_id }
}

export default function WorkspacePanel({ workflowId, onChange, history, name, onBack }: {
  workflowId: string
  onChange: () => void
  history: ReactNode
  name: string
  onBack: () => void
}) {
  const [state, setState] = useState<Workspace | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [artifacts, setArtifacts] = useState<Artifact[]>([])
  const [material, setMaterial] = useState('')
  const [rights, setRights] = useState(false)
  const [productId, setProductId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [units, setUnits] = useState<Artifact['units']>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [runs, setRuns] = useState<AgentRun[]>([])
  const [runEvents, setRunEvents] = useState<{ id: string; sequence: number; kind: string; summary: string; created_at: string }[]>([])
  const [selectedArtifact, setSelectedArtifact] = useState<string | null>(null)
  const [editUnitId, setEditUnitId] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [recommendationNotice, setRecommendationNotice] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  async function refresh() {
    const s = await api.workspace(workflowId)
    const a = await api.artifacts(workflowId)
    setState(s); setArtifacts(a); setMaterial(s.material); setRights(s.rights_confirmed); setProductId(s.product_id)
    const latest = a.find(v => s.step === 'completed' && v.status === 'saved') || a.find(v => v.status !== 'stale' && (s.step !== 'storyboarding' || v.kind === 'storyboard'))
    setSelectedArtifact(latest?.id || null)
    setEditing(false)
    setTitle(latest?.title || ''); setUnits(latest?.units || [{ id: crypto.randomUUID(), text: '', image_description: '' }]); setDirty(false)
  }
  useEffect(() => {
    if (!showSearch || state?.step !== 'product_selection') return
    api.products('', 'active').then(setProducts).catch(e => setError(e.message))
  }, [showSearch, state?.step])
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [workflowId])
  useEffect(() => {
    let active = true
    async function poll() {
      try {
        const rows = await api.agentRuns(workflowId)
        const events = rows[0] ? await api.runEvents(rows[0].id) : []
        if (active) { setRuns(rows); setRunEvents(events) }
      } catch (e) { if (active) setError((e as Error).message) }
    }
    void poll(); const timer = window.setInterval(poll, 3000)
    return () => { active = false; window.clearInterval(timer) }
  }, [workflowId])
  const latestRunId = runs[0]?.id
  const observed = useRef<string | null>(null)
  useEffect(() => {
    const run = runs[0]
    if (!run || !state) return
    if (run.status === 'running' || run.status === 'queued') observed.current = run.id
    if (run.status !== 'completed' || observed.current === run.id + ':loaded' || dirty) return
    if (observed.current !== run.id) return
    observed.current = run.id + ':loaded'
    refresh().then(onChange).catch(e => setError(e.message))
  }, [latestRunId, runs[0]?.status, !!state])

  useEffect(() => {
    if (!latestRunId) return
    const source = new EventSource(`/api/v1/agent-runs/${latestRunId}/events/stream`)
    source.onmessage = event => {
      const item = JSON.parse(event.data)
      setRunEvents(current => [...current.filter(e => e.id !== item.id), item].sort((a, b) => a.sequence - b.sequence))
    }
    source.addEventListener('finished', () => source.close())
    source.addEventListener('access_revoked', () => { source.close(); setRunEvents([]); setError('会话或产品授权已变化，请刷新页面') })
    return () => source.close()
  }, [latestRunId])
  async function startRun(revision: number, edit?: Parameters<typeof api.startAgentRun>[3]) {
    const run = await api.startAgentRun(workflowId, revision, crypto.randomUUID(), edit)
    observed.current = run.id
    setRuns(previous => [run, ...previous.filter(item => item.id !== run.id)])
  }
  async function perform(action: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await action(); await refresh(); onChange() }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  if (!state) return error ? <Alert type="error" title={error} /> : <Empty description="正在读取工作流资料" />
  const latest = artifacts.find(a => a.id === selectedArtifact)
  const running = runs.find(r => r.status === 'queued' || r.status === 'running')
  const pending = !!running
  const canWrite = ['article', 'text'].includes(state.content_type)
  const quick = canWrite && state.step !== 'completed' && <Button type={state.step === 'drafting' ? 'primary' : 'default'} loading={pending}
    disabled={busy || pending || dirty || !rights || material.trim().length < 20 || (state.step !== 'material_review' && material !== state.material)}
    onClick={() => Modal.confirm({
      title: '生成一篇纯文字稿？',
      content: '将已确认的参考素材和选题发送给文章创作主模型，按用量计费。' +
        (state.product_id ? '使用已确认的产品资料。' : '不使用产品资料，跳过产品推荐。') + '不生成图片，不自动发布。',
      okText: '确认生成', cancelText: '取消',
      onOk: () => perform(async () => {
        await startRun(state.revision, {
          operation: 'quick',
          source: state.step === 'material_review' ? { revision: state.revision, material, rights_confirmed: true } : undefined,
        })
      }),
    })}>AI 直接成稿</Button>
  const review = state.step === 'material_review'
  const complete = state.step === 'completed'
  const ready = rights && material.trim().length >= 20
  const confirmMaterial = <Button type={review ? 'primary' : 'default'}
    disabled={busy || pending || !ready || dirty} onClick={() => Modal.confirm({
      title: '确认参考素材？',
      content: review ? '使用当前素材进入下一步。' : '重新确认会使已有产品选择和草稿失效。',
      onOk: () => perform(async () => {
        await api.setMaterial(workflowId, state.revision, material)
        setRecommendations([])
        setRecommendationNotice('')
      }),
    })}>{review ? '确认并继续' : '重新确认素材'}</Button>

  const source = <div className="station-source">
    {complete ? <div className="work-original">{state.material || '暂无素材'}</div> : <>
      <Input.TextArea rows={7} aria-label="参考正文或视频文字稿" placeholder="粘贴有权使用的正文或视频文字稿，至少 20 字"
        value={material} disabled={busy || pending} maxLength={100000} onChange={e => setMaterial(e.target.value)} />
      <Checkbox checked={rights} disabled={busy || pending} onChange={e => setRights(e.target.checked)}>我确认有权使用所提交的素材</Checkbox>
      {material.trim().length < 20 && <Typography.Text type="secondary">请填写至少 20 字有效素材。</Typography.Text>}
      <Space wrap>{confirmMaterial}{review && quick}</Space>
    </>}
    {state.topic && <Card title="已选创作方向" extra={state.topic.origin === 'analyst' ? 'AI 选题' : '本地模板'}>
      <Typography.Text type="secondary">{state.topic.format}</Typography.Text>
      <Typography.Title level={5}>{state.topic.title}</Typography.Title>
      <Typography.Paragraph>{state.topic.angle}</Typography.Paragraph>
      <Typography.Text type="secondary">写作时将参考此方向，产品事实仍以已确认的资料为准。</Typography.Text>
    </Card>}
    {state.product_snapshot && <Card title={`已选产品 · ${state.product_snapshot.name}`}><Typography.Paragraph>{state.product_snapshot.description}</Typography.Paragraph></Card>}
    {state.step === 'storyboarding' && artifacts.find(a => a.kind === 'script' && a.status === 'approved') && <Card title="已确认剧本（分镜输入）">{artifacts.find(a => a.kind === 'script' && a.status === 'approved')?.units.map(u => <Typography.Paragraph key={u.id}>{u.text}</Typography.Paragraph>)}</Card>}
  </div>
  const records = <>
    <small>工作流 ID · {workflowId.slice(0, 12)}</small>
    {error && <Alert type="error" title={error} />}
    {runs.length > 0 && <Card title="Agent 执行过程"><Typography.Paragraph>最新任务：{({ queued: '排队中', running: '执行中', completed: state.step === 'completed' ? '已保存成果' : '等待人工确认', failed: '失败', uncertain: '中断待核对', cancelled: '已取消' }[runs[0].status] || runs[0].status)}</Typography.Paragraph>{pending && <Button danger disabled={busy} onClick={() => Modal.confirm({ title: '取消当前任务？', content: '已发出的模型请求可能仍计费，结果不会提交。', onOk: () => perform(() => api.cancelAgentRun(running.id)) })}>取消任务</Button>}<Timeline items={runEvents.map(e => ({ content: <><Typography.Text>{e.summary}</Typography.Text><br /><Typography.Text type="secondary">{new Date(e.created_at).toLocaleString()}</Typography.Text></> }))} /></Card>}
    {runs.length > 0 && <strong>工作流操作记录</strong>}
    {history}
  </>
  return <>
    <ProductionLine name={name} onBack={onBack} history={records} source={review ? undefined : source}
      issue={error && <Alert type="error" showIcon title={error} />}
      type={state.content_type === 'video' || state.content_type === 'text' ? state.content_type : 'article'}
      busy={busy} progress={lineProgress(state, running)}>
      {runs[0]?.error && !complete && <Alert type="warning" showIcon title={runs[0].error} />}
      {review && source}
      {state.step === 'product_selection' && <div className="product-stop">
        <p>为本次创作搭配产品，也可以直接跳过。</p>
        <Space wrap>
          {(recommendations.length || recommendationNotice ? [65, 60] : [65]).map(threshold => <Button key={threshold} disabled={busy} onClick={() => Modal.confirm({ title: `获取适配分 ≥ ${threshold} 的推荐？`, content: '将参考素材发送给已配置的嵌入与推荐模型，按预算计费。仅授权产品参与召回。', onOk: async () => { setBusy(true); setError(''); try { const result = await api.recommendations(workflowId, state.revision, threshold); setRecommendations(result.items); setRecommendationNotice(result.notice) } catch (e) { setError((e as Error).message) } finally { setBusy(false) } } })}>{threshold === 65 ? '智能推荐' : '扩大推荐范围'}</Button>)}
          <Button onClick={() => setShowSearch(true)}>搜索授权产品</Button>
        </Space>
        {recommendationNotice && <Alert type="info" title={recommendationNotice} />}
        {recommendations.map(item => <Card key={item.product_id} size="small" title={`${item.name} · ${item.score} 分`} extra={<Button onClick={() => setProductId(item.product_id)}>选择此产品</Button>}><Typography.Paragraph>{item.reason}</Typography.Paragraph><Typography.Paragraph>产品依据：{item.evidence}</Typography.Paragraph><Typography.Text type="secondary">向量 {item.semantic_score} / 关键词 {item.keyword_score} / 召回 {item.retrieval_score}</Typography.Text></Card>)}
        {showSearch && <Select showSearch optionFilterProp="label" allowClear style={{ width: '100%' }} value={productId} placeholder="搜索启用的授权产品" onChange={v => setProductId(v || null)} options={products.map(p => ({ value: p.id, label: `${p.name} · ${p.sku}` }))} />}
        {productId && <Space wrap>已选 · {products.find(p => p.id === productId)?.name || recommendations.find(p => p.product_id === productId)?.name}
          <Button type="link" onClick={() => setProductId(null)}>清除</Button>
        </Space>}
        <Space wrap className="work-save">
          <Button type="primary" disabled={busy} onClick={() => perform(() => api.chooseProduct(workflowId, state.revision, productId))}>
            {productId ? '确认产品，进入创作' : '跳过选品，进入创作'}
          </Button>
          {!productId && quick}
        </Space>
      </div>}
      {complete && latest && <Alert type="success" showIcon title="成果已保存至内容创作"
        action={<Button href={`/api/v1/contents/${latest.id}/download`}>下载成果</Button>} />}
      {(state.step === 'drafting' || state.step === 'storyboarding' || state.step === 'completed') && <div className="draft-editor">
        {!latest && !editing && !complete && <div className="draft-intro">
          <strong>{state.step === 'storyboarding' ? '剧本已确认，可以开始分镜设计' : '素材已就位'}</strong>
          <p>{state.product_snapshot ? '已搭配产品 · ' + state.product_snapshot.name : name}</p>
        </div>}
        {!complete && <Space wrap>
          {quick}
          <Button type={canWrite ? 'default' : 'primary'} loading={busy || pending} disabled={dirty || pending} onClick={() => Modal.confirm({ title: '生成候选内容？', content: '使用对应已发布的创作 Agent，按预算调用模型。未保存的修改请先保存。', onOk: () => perform(() => startRun(state.revision)) })}>{state.step === 'storyboarding' ? '生成分镜' : canWrite ? '生成候选稿' : '生成剧本'}</Button>
          <Button disabled={busy || dirty} onClick={() => setEditing(!editing)}>
            {editing ? '收起编辑' : latest ? '编辑稿件' : '手动创作'}
          </Button>
          <Button type="link" disabled={busy || dirty} onClick={() => perform(async () => {})}>刷新候选</Button>
        </Space>}
        {latest &&         <Select disabled={dirty || busy} style={{ width: '100%' }} value={selectedArtifact} placeholder="选择候选或历史版本" onChange={id => { const row = artifacts.find(a => a.id === id); if (row) { setSelectedArtifact(id); setTitle(row.title); setUnits(row.units); setDirty(false) } }} options={artifacts.filter(a => a.status !== 'stale' && (state.step !== 'completed' || a.status === 'saved')).map(a => ({ value: a.id, label: `v${a.version} · ${a.title} · ${a.origin === 'agent' ? 'Agent' : '人工'}` }))} />}
        {!editing && latest && <article className="line-preview">
          <h3>{title}</h3>
          {units.map(unit => <div key={unit.id}>
            <p>{unit.text}</p>
            {unit.image_asset_id && <Image width="100%" src={`/api/v1/workflows/${workflowId}/assets/${unit.image_asset_id}`} alt={unit.image_description || '配图'}/>}
            {unit.image_description && <small>{unit.image_description}</small>}
            <small>{[unit.shot_size, unit.camera_movement, unit.composition, unit.duration_seconds ? unit.duration_seconds + ' 秒' : ''].filter(Boolean).join(' · ')}</small>
          </div>)}
        </article>}
        {editing && <>
        <Input value={title} maxLength={300} placeholder="稿件标题" disabled={busy || state.step === 'completed'} onChange={e => { setTitle(e.target.value); setDirty(true) }} />
        {units.map((unit, i) => <Card key={unit.id} size="small" title={`段落 / 场景 ${i + 1}`} extra={state.step !== 'completed' && <Space><Button disabled={busy || pending || dirty || !latest} onClick={() => { setEditUnitId(unit.id); setInstruction('') }}>局部修改</Button><Button danger disabled={busy || units.length === 1} onClick={() => { setUnits(units.filter(u => u.id !== unit.id)); setDirty(true) }}>移除</Button></Space>}>
          <Input.TextArea rows={4} value={unit.text} disabled={busy || state.step === 'completed'} onChange={e => { setUnits(units.map(u => u.id === unit.id ? { ...u, text: e.target.value } : u)); setDirty(true) }} />
          <Input value={unit.image_description} placeholder="图片占位或画面描述" disabled={busy || state.step === 'completed'} onChange={e => { setUnits(units.map(u => u.id === unit.id ? { ...u, image_description: e.target.value } : u)); setDirty(true) }} />
          {latest?.kind === 'script' && <InputNumber value={unit.duration_seconds} min={0.1} max={60} addonAfter="场景秒数" disabled={busy || state.step === 'completed'} onChange={value => { setUnits(units.map(u => u.id === unit.id ? { ...u, duration_seconds: value || 0 } : u)); setDirty(true) }} />}
          {unit.image_asset_id && <Image width={240} src={`/api/v1/workflows/${workflowId}/assets/${unit.image_asset_id}`} alt={unit.image_description || '稿件配图'} />}
          {state.step !== 'completed' && !!unit.image_description && latest && <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} disabled={busy || dirty || pending} beforeUpload={file => { void perform(() => api.attachImage(workflowId, latest.id, unit.id, state.revision, file)); return false }}><Button disabled={busy || dirty || pending}>上传此处配图（最多10MB）</Button></Upload>}
          {(state.step === 'storyboarding' || latest?.kind === 'storyboard') && <Space wrap>
            {(['shot_size', 'camera_movement', 'composition'] as const).map((key, index) => <Input key={key} value={unit[key]} placeholder={['景别', '运镜', '构图'][index]} disabled={busy || state.step === 'completed'} onChange={e => { setUnits(units.map(u => u.id === unit.id ? { ...u, [key]: e.target.value } : u)); setDirty(true) }} />)}
            <InputNumber value={unit.duration_seconds} min={0.1} max={60} addonAfter="秒" disabled={busy || state.step === 'completed'} onChange={value => { setUnits(units.map(u => u.id === unit.id ? { ...u, duration_seconds: value || 0 } : u)); setDirty(true) }} />
          </Space>}
        </Card>)}
        </>}
        {!complete && (latest || editing) && <Space wrap className="work-save">
          {editing && <Button disabled={busy} onClick={() => { setUnits([...units, { id: crypto.randomUUID(), text: '', image_description: '' }]); setDirty(true) }}>添加段落</Button>}
          {editing && <Button type="primary" disabled={busy || pending || !title.trim() || units.some(u => !u.text.trim())} onClick={() => perform(() => api.saveDraft(workflowId, state.revision, title, units))}>保存新版本</Button>}
          <Button disabled={busy || pending || dirty || !latest} onClick={() => Modal.confirm({ title: '触发可选 AI 审核？', content: '使用已发布的内容审核 Agent 检查当前版本，可能产生费用。审核后修改内容须重新审核。', onOk: () => latest && perform(() => startRun(state.revision, { artifact_id: latest.id, operation: 'review' })) })}>AI 审核</Button>
          <Button type="primary" disabled={busy || pending || dirty || !latest} onClick={() => Modal.confirm({ title: latest?.kind === 'script' ? '确认剧本并进入分镜？' : '确认保存成果？', content: '确认当前版本，保留其实际审核状态；剧本确认后进入分镜设计。', onOk: () => latest && perform(() => api.finalize(workflowId, state.revision, latest.id)) })}>{latest?.kind === 'script' ? '确认剧本，进入分镜' : '确认成果'}</Button>
        </Space>}
        {artifacts.length > 0 && <Typography.Paragraph>历史版本：{artifacts.map(v => `v${v.version}${v.status === 'stale' ? '（已失效）' : ''}`).join('、') || '暂无'}</Typography.Paragraph>}
        {latest && <Alert type={latest.review_status === 'AI审核通过' ? 'success' : 'info'} title={`当前版本：${latest.review_status || '未审核'}`} />}
        {latest?.findings?.map((finding, i) => <Card key={i} size="small" title={`段落 ${finding.unit_id}`}><Typography.Paragraph>原文：{finding.excerpt}</Typography.Paragraph><Typography.Paragraph>{finding.reason}</Typography.Paragraph><Typography.Paragraph>建议：{finding.suggestion}</Typography.Paragraph></Card>)}

      </div>}
    </ProductionLine>
    <Modal title="描述本段需要如何修改" open={!!editUnitId} confirmLoading={busy} onCancel={() => setEditUnitId(null)} okButtonProps={{ disabled: !instruction.trim() || pending }} onOk={() => { if (latest && editUnitId) void perform(async () => { await startRun(state.revision, { artifact_id: latest.id, unit_id: editUnitId, instruction }); setEditUnitId(null) }) }}>
      <Typography.Paragraph>只允许修改所选段落。标题及其他段落由系统逐字校验，超出范围的结果不会成为可用候选。</Typography.Paragraph>
      <Input.TextArea rows={4} maxLength={2000} value={instruction} onChange={e => setInstruction(e.target.value)} />
    </Modal>
  </>
}
