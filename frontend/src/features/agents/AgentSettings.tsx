import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Form, Grid, Input, InputNumber, Select, Space, Tabs, Typography, Modal } from 'antd'
import { api, type AgentConfig, type AgentConfigVersion, type ModelConnection, type SkillVersion } from '../../api'
import ModelConnections from './ModelConnections'
import BudgetSettings from './BudgetSettings'
import SkillLibrary from './SkillLibrary'
import MCPSettings from './MCPSettings'
import RecommendationSettings from './RecommendationSettings'
import { agentKeys, extraAgentKeys } from '../../workspaceRoute'
import { profiles } from './templates'



const tools = ['search_authorized_products', 'get_product_evidence', 'get_hotspot_material', 'read_allowed_asset', 'create_image_candidate', 'check_claims', 'save_draft_candidate']
const defaults: AgentConfig = { primary_model_id: null, fallback_model_id: null, prompt: '', variables: {}, temperature: 0.7, max_tokens: 4096, timeout_seconds: 120, retries: 0, concurrency: 1, max_iterations: 3, max_tool_calls: 0, budget: 0, skills: [], allowed_tools: [] }
type Values = Omit<AgentConfig, 'variables'> & { variable_json: string }

function Editor({ agent }: { agent: string }) {
  const profile = profiles[agent]
  const advanced = useRef<HTMLDetailsElement>(null)
  const [trial, setTrial] = useState<AgentConfigVersion | null>(null)
  const [sample, setSample] = useState('')
  const [trialIndustry, setTrialIndustry] = useState('')
  const [outputs, setOutputs] = useState<{ model: string; text: string }[]>([])
  const [trialError, setTrialError] = useState('')
  const [dirty, setDirty] = useState(false)
  function changed() { setDirty(true); setResult(null); setNotice('') }
  const [currency, setCurrency] = useState('团队币种')
  const [industry, setIndustry] = useState('')
  const [editing, setEditing] = useState(false)
  const canEdit = ['writer', 'screenwriter', 'storyboard'].includes(agent)
  const [form] = Form.useForm<Values>()
  const [versions, setVersions] = useState<AgentConfigVersion[]>([])
  const [tests, setTests] = useState<{ version: number; rows: Awaited<ReturnType<typeof api.agentTests>> } | null>(null)
  async function history(version: AgentConfigVersion) {
    setBusy(true); setError('')
    try { setTests({ version: version.version, rows: await api.agentTests(agent, version.id) }) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const [models, setModels] = useState<ModelConnection[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.validateAgentConfig>> | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [notice, setNotice] = useState('')
  const [library, setLibrary] = useState<SkillVersion[]>([])
  function fill(config: AgentConfig) { form.setFieldsValue({ ...config, variable_json: JSON.stringify(config.variables, null, 2) }); setResult(null) }
  async function refresh() {
    const [history, connections, skills, policy] = await Promise.all([api.agentVersions(agent), api.modelConnections(), api.skills(), api.budget().catch(() => null)])
    if (policy) setCurrency(policy.currency)
    setLibrary(skills.filter(s => s.status === 'published' && s.manifest.agents.includes(agent)))
    const available = connections.filter(m => m.enabled && (m.options.capability || 'text') === 'text')
    setVersions(history); setModels(available)
    fill(history[0]?.configuration || {
      ...defaults, prompt: profile.prompt, temperature: profile.temperature, max_tokens: profile.max_tokens,
      primary_model_id: available.length === 1 ? available[0].id : null,
    })
    setLoaded(true)
  }
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  async function act(save: boolean, publish = false) {
    setBusy(true); setError(''); setNotice(''); if (save) setResult(null)
    try {
      const values = await form.validateFields()
      const { variable_json, ...rest } = values
      const variables = JSON.parse(variable_json || '{}')
      if (!variables || Array.isArray(variables) || typeof variables !== 'object' || Object.values(variables).some(v => typeof v !== 'string')) throw new Error('变量必须是 JSON 对象，且值均为字符串')
      const config = { ...rest, primary_model_id: rest.primary_model_id || null, fallback_model_id: rest.fallback_model_id || null, variables }
      if (save) {
        const saved = await api.saveAgentConfig(agent, versions[0]?.version || 0, config, publish, versions.find(v => v.status === 'published')?.id || null)
        setVersions([saved, ...versions.map(v => publish && v.status === 'published' ? { ...v, status: 'retired' } : v)]); fill(saved.configuration); setDirty(false)
        setNotice((publish ? '已发布 v' : '已保存草稿 v') + saved.version)
      }
      else setResult(await api.validateAgentConfig(agent, config, industry, editing))
    } catch (e) {
      if (advanced.current && (e instanceof SyntaxError || !(e instanceof Error))) advanced.current.open = true
      setResult(null)
      setError(e instanceof SyntaxError ? '请检查高级设置中的运行变量，需填写有效 JSON。' : e instanceof Error ? e.message : '请检查表单填写')
    }
    finally { setBusy(false) }
  }
  async function runTrial() {
    if (!trial) return
    setBusy(true); setTrialError(''); setOutputs([])
    try {
      const response = await api.testAgentConfig(agent, trial.id, sample, trialIndustry)
      setOutputs(response.outputs)
    } catch (e) { setTrialError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function publishVersion(id: string) {
    setBusy(true); setError(''); setNotice('')
    try {
      await api.publishAgentConfig(agent, id, versions.find(v => v.status === 'published')?.id || null)
      setNotice('版本已发布')
      setVersions(await api.agentVersions(agent))
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  function versionControls(v: AgentConfigVersion) {
    return (<Space key={v.id} wrap style={{ display: 'flex', marginTop: 8 }}><Typography.Text>v{v.version} · {v.status === 'published' ? '生效版本' : '未生效'}</Typography.Text>
        <Button disabled={busy} onClick={() => history(v)}>测试记录</Button>
        <Button disabled={busy} onClick={() => { setTrial(v); setSample(''); setTrialIndustry(''); setOutputs([]); setTrialError('') }}>测试 Agent（可选）</Button>
        <Button disabled={busy || v.status === 'published'} onClick={() => Modal.confirm({ title: `发布 v${v.version}？`, content: '将立即使用此版本和当前模型连接，不会调用模型。', onOk: () => publishVersion(v.id) })}>{v.status === 'retired' ? '回滚到此版本' : '发布版本'}</Button>
      </Space>)
  }
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {notice && <Alert type="success" title={notice} />}
    {error && <Alert type="error" title={error} />}
    <Card className="agent-editor" title={profile.name} extra={versions.some(v => v.status === 'published')
      ? '生效版本 v' + versions.find(v => v.status === 'published')?.version : '尚未发布'}>
      <Typography.Paragraph type="secondary">{profile.task}</Typography.Paragraph>
      {loaded && !models.length && <Alert type="warning" title="请在模型连接中启用文本模型。现在仍可编辑和预览提示词。" />}
      <Form form={form} layout="vertical" disabled={busy || !loaded} onValuesChange={changed}>
        <div>
          <Form.Item name="primary_model_id" label="使用模型"><Select allowClear placeholder="选择已启用的文本模型" options={models.map(m => ({ value: m.id, label: m.name + ' / ' + m.model_name }))} /></Form.Item>
        </div>
        <div className="agent-prompt-heading">
          <label htmlFor="agent-prompt">系统提示词</label>
        <Button type="link" size="small" onClick={() => Modal.confirm({ title: '载入内置提示词？', content: '只替换当前编辑区提示词，保存后才创建新版本；原有历史版本不变。', onOk: () => { form.setFieldValue('prompt', profile.prompt); changed() } })}>恢复内置提示词</Button>
        </div>
        <Form.Item name="prompt" rules={[{ required: true, whitespace: true, message: '请填写提示词或恢复内置提示词' }]}>
          <Input.TextArea id="agent-prompt" rows={7} maxLength={50000} />
        </Form.Item>
        <details ref={advanced} className="agent-options">
          <summary>高级设置 · 费用上限、备用模型、生成参数、变量与 Skill</summary>
          <Form.Item name="budget" extra="0 表示仅受团队每日预算限制。" tooltip="0 表示不另设单次上限，仍受团队每日预算限制。" label={'单次费用上限（' + currency + '）'} rules={[{ required: true }]}><InputNumber min={0} max={10000} step={0.1} style={{width:'100%'}} /></Form.Item>
          <Form.Item name="fallback_model_id" label="备用模型"><Select allowClear style={{ width: 240 }} options={models.map(m => ({ value: m.id, label: m.name }))} /></Form.Item>
        <Button onClick={() => { form.setFieldsValue({ temperature: profile.temperature, max_tokens: profile.max_tokens }); changed() }}>
          应用建议参数 · 温度 {profile.temperature} / {profile.max_tokens} Token
        </Button>
        <Form.Item name="variable_json" label="运行变量（JSON，提示词中使用 {{变量名}}）"><Input.TextArea rows={3} /></Form.Item>
        <Space wrap>{([
          ['temperature', '温度', 0, 2], ['max_tokens', '最大输出 Token', 1, 128000], ['timeout_seconds', '超时（秒）', 1, 600],
          ['retries', '重试次数', 0, 5], ['concurrency', '并发上限', 1, 20], ['max_iterations', '最大循环次数', 1, 20],
          ['max_tool_calls', '最大工具调用数', 0, 100],
        ] as const).map(([name, label, min, max]) => <Form.Item key={name} hidden={['retries','max_tool_calls','concurrency'].includes(name) || (name === 'max_iterations' && !canEdit)} name={name} label={label} rules={[{ required: true }]}><InputNumber min={min} max={max} step={name === 'temperature' ? 0.1 : 1} /></Form.Item>)}</Space>

        <Form.Item noStyle shouldUpdate>{() => <Form.Item hidden={!form.getFieldValue('allowed_tools')?.length} name="allowed_tools" label="工具执行尚未接入，请清空旧白名单"><Select mode="multiple" allowClear options={tools.map(value => ({ value, label: value, disabled: !form.getFieldValue('allowed_tools')?.includes(value) }))} /></Form.Item>}</Form.Item>
        <Typography.Title level={5}>Skill 版本快照</Typography.Title>
        <Select style={{ width: '100%' }} value={undefined} placeholder="绑定已发布的 Skill 版本" options={library.map(s => ({ value: s.id, label: `${s.manifest.name} · v${s.version}` }))} onChange={id => { const s = library.find(row => row.id === id); if (s) { changed(); form.setFieldValue('skills', [...(form.getFieldValue('skills') || []), { name: s.manifest.name, version: String(s.version), content: s.content, source_version_id: s.id }]) } }} />
        <Form.List name="skills">{(fields, { add, remove }) => <>{fields.map(field => <Card key={field.key} size="small" extra={<Button danger onClick={() => remove(field.name)}>移除</Button>}>
          <Form.Item name={[field.name, 'source_version_id']} hidden><Input /></Form.Item>
          <Form.Item name={[field.name, 'name']} label="Skill 名称" rules={[{ required: true }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name={[field.name, 'version']} label="版本标识" rules={[{ required: true }]}><Input maxLength={40} /></Form.Item>
          <Form.Item name={[field.name, 'content']} label="SKILL.md 正文" rules={[{ required: true }]}><Input.TextArea rows={5} maxLength={30000} /></Form.Item>
        </Card>)}<Button onClick={() => add({ name: '', version: '1', content: '' })}>添加 Skill</Button></>}</Form.List>
        </details>
        <Space wrap style={{ marginTop: 16 }}><Button type="primary" loading={busy} onClick={() => act(true, true)}>保存并发布</Button><Button onClick={() => act(true)}>保存草稿</Button><Button loading={busy} onClick={() => act(false)}>免费预览</Button>{dirty && versions[0] && <Button type="text" onClick={() => { fill(versions[0].configuration); setDirty(false); setNotice(''); setError('') }}>撤销修改</Button>}</Space>
      </Form>
      {versions[0] && !dirty && versionControls(versions[0])}
    </Card>
    <Modal centered width={720} title={profile.name + ' · 测试 v' + trial?.version} open={!!trial}
      onCancel={() => { if (!busy) setTrial(null) }} onOk={runTrial} confirmLoading={busy}
      okText={sample.trim() ? '发送样例' : '测试连通性'} cancelText="关闭">
      <Space orientation="vertical" style={{width:'100%'}}>
        <Alert type="info" title="会调用所选主备模型并计费。仅展示模型原始回复，不写入业务工作流。请勿填写敏感信息。" />
        <Input disabled={busy} placeholder="样例题材或行业（用于匹配 Skill）" maxLength={100} value={trialIndustry} onChange={e => setTrialIndustry(e.target.value)} />
        <Input.TextArea disabled={busy} rows={5} maxLength={8000} placeholder={agent === 'writer' ? '粘贴参考正文，按公众号事实改写试写一篇。留空仅测试连通性。' : agent === 'reviewer' ? '输入包含 material 和 artifact（title、units）的 JSON。留空仅测试连通性。' : '输入测试素材或 JSON，留空仅测试连通性。'} value={sample} onChange={e => setSample(e.target.value)} />
        {trialError && <Alert type="error" title={trialError} />}
        {outputs.map((o,i) => <Card key={i} size="small" title={o.model}><Typography.Paragraph copyable style={{whiteSpace:'pre-wrap'}}>{o.text}</Typography.Paragraph></Card>)}
      </Space>
    </Modal>
    <Modal width={920} centered open={!!result} title={profile.name + ' · 系统提示词预览'} footer={null} onCancel={() => setResult(null)}>
      <Space orientation="vertical" style={{width:'100%'}}>
        <Space wrap>
          <Input placeholder="预览题材，如家庭争议、综合新闻" style={{width:280}} value={industry} onChange={e => setIndustry(e.target.value)} />
          {canEdit && <Select value={editing ? 'edit' : 'draft'} onChange={v => setEditing(v === 'edit')}
            options={[{value:'draft',label:'生成初稿'}, {value:'edit',label:'局部修改'}]} />}
          <Button type="primary" loading={busy} onClick={() => act(false)}>更新预览</Button>
        </Space>
        <Typography.Text type="secondary">修改条件后点击更新预览。仅校验配置，不发送模型请求。公众号初稿按事实改写预览，题材也用于匹配 Skill。</Typography.Text>
        {result?.errors.map(e => <Alert key={e} type="error" title={e} />)}
        {result?.warnings.map(e => <Alert key={e} type="warning" title={e} />)}
        {result?.valid && !result.warnings.length && <Alert type="success" title="静态校验通过，尚未验证模型响应。" />}
        <Typography.Paragraph copyable style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.8}}>{result?.system_prompt}</Typography.Paragraph>
      </Space>
    </Modal>
    {!!versions.length && <Card size="small"><details className="agent-history"><summary>历史版本与回滚（{versions.length}）</summary><Select placeholder="载入历史版本编辑（另存为新版本）" style={{ width: '100%' }} value={undefined} onChange={id => { const row = versions.find(v => v.id === id); if (row) { fill(row.configuration); changed() } }} options={versions.map(v => ({ value: v.id, label: `v${v.version} · ${new Date(v.created_at).toLocaleString()} · ${v.status === 'published' ? '已发布' : v.status === 'retired' ? '已替换' : '草稿'}` }))} />
      <Modal title={`v${tests?.version} · 最近 20 次真实测试`} open={!!tests} onCancel={() => setTests(null)} footer={null}>
        <p>记录反映测试当时的配置。测试结果不影响发布。</p>
        {!tests?.rows.length && <p>暂无测试记录</p>}
        {tests?.rows.map(t => <Alert key={t.id} type={t.succeeded ? 'success' : 'warning'} style={{ marginBottom: 8 }}
          title={new Date(t.created_at).toLocaleString()} description={t.summary} />)}
      </Modal>
      {versions.slice(1).map(versionControls)}
      </details>
    </Card>}
  </Space>
}

export default function AgentSettings({ tab, agent, onNavigate }: {
  tab: string; agent: string; onNavigate: (path: string) => void
}) {
  const { md } = Grid.useBreakpoint()
  const roles = (section: string, keys: string[]) => <Tabs className="agent-roles" activeKey={agent}
    onChange={key => onNavigate('/agents/' + section + '/' + key)} tabPosition={md ? 'left' : 'top'}
    destroyOnHidden items={keys.map(key => ({ key, label: profiles[key].name, children: <Editor agent={key} /> }))} />
  return <Tabs className="agent-settings" activeKey={tab} onChange={key => onNavigate('/agents/' + key)} destroyOnHidden items={[
    { key: 'manage', label: 'Agent 管理', children: roles('manage', agentKeys) },
    { key: 'models', label: '模型连接', children: <ModelConnections /> },
    { key: 'skills', label: 'Skill 版本库', children: <SkillLibrary /> },
    { key: 'budget', label: '预算与用量', children: <BudgetSettings /> },
    { key: 'mcp', label: 'MCP 与工具', children: <MCPSettings /> },
    { key: 'other', label: '选品与视频', children: roles('other', extraAgentKeys) },
    { key: 'retrieval', label: '产品检索', children: <RecommendationSettings /> },
  ]} />
}
