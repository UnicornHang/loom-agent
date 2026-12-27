import './model-connections.css'
import { useEffect, useState } from 'react'
import { Alert, App, Button, Card, Form, Input, InputNumber, Select, Modal, Space, Switch, Table, Tag } from 'antd'
import { api, type ModelConnection, type ModelConnectionInput } from '../../api'

const presets = [
  { label: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', currency: 'USD' },
  { label: 'DeepSeek', url: 'https://api.deepseek.com', model: 'deepseek-flash', currency: 'CNY' },
  { label: '通义千问 · 百炼北京', url: 'https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', currency: 'CNY' },
  { label: '自定义 · OpenAI 兼容', url: '', model: '', currency: 'CNY' },
]
const capabilities = [{ value: 'text', label: '文本' }, { value: 'embedding', label: '嵌入 / 向量' }]

export default function ModelConnections() {
  const { message } = App.useApp()
  const [rows, setRows] = useState<ModelConnection[]>([])
  const [editing, setEditing] = useState<ModelConnection | null>(null)
  const [probe, setProbe] = useState<ModelConnection | null>(null)
  const [policy, setPolicy] = useState<{ daily_limit: number; currency: string }>()
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<ModelConnectionInput>()
  const url = Form.useWatch('base_url', form)
  const embedding = Form.useWatch(['options', 'capability'], form) === 'embedding'
  const needsKey = !editing || url?.trim().replace(/\/+$/, '') !== editing.base_url

  async function refresh() {
    const [connections, current] = await Promise.all([api.modelConnections(), api.budget().catch(() => undefined)])
    setRows(connections); setPolicy(current)
  }
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  function applyPreset(index: number) {
    const p = presets[index]
    form.setFieldsValue({ base_url: p.url, model_name: p.model, api_key: '', enabled: false,
      options: { capability: 'text', currency: policy?.currency || p.currency, input_price: 0, output_price: 0 } })
  }
  function edit(row: ModelConnection | null) {
    setEditing(row); form.resetFields()
    if (row) form.setFieldsValue({ ...row, api_key: '' })
    else applyPreset(0)
    setError(''); setNotice(''); setOpen(true)
  }
  async function save(values: ModelConnectionInput) {
    setBusy(true); setError('')
    try {
      if (embedding) values.options.output_price = 0
      await api.saveModelConnection({ ...values, revision: editing?.revision }, editing?.id)
      setOpen(false); form.resetFields()
      setNotice('连接已保存。请测试连接，并在 Agent 管理中测试和发布使用此连接的版本。')
      await refresh()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function test() {
    if (!probe || busy) return
    setBusy(true); setError('')
    try {
      const r = await api.testModelConnection(probe)
      void message.success([probe.name, '连接成功', r.elapsed_ms + ' ms', r.dimensions && r.dimensions + ' 维'].filter(Boolean).join(' · '), 3)
      setProbe(null)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <Card title="模型连接" extra={<Space><Button disabled={busy} onClick={() => { setError(''); setNotice(''); refresh().catch(e => setError(e.message)) }}>刷新</Button><Button type="primary" onClick={() => edit(null)}>添加连接</Button></Space>}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Alert type="info" showIcon title="测试连接无需设置预算或单价。Agent 版本测试和正式调用仍需配置预算与价格。" />
      {notice && <Alert type="success" showIcon title={notice} />}
      {error && !open && !probe && <Alert type="error" title={error} />}
      <Table rowKey="id" dataSource={rows} pagination={{ pageSize: 8 }} scroll={{ x: 800 }} columns={[
        { title: '连接 / 模型 ID', render: (_, r) => <><strong>{r.name}</strong><br />{r.model_name}</> },
        { title: '能力', render: (_, r) => capabilities.find(c => c.value === (r.options.capability || 'text'))?.label || '暂不支持' },
        { title: '基础地址', dataIndex: 'base_url', ellipsis: true },
        { title: '输入 / 输出 (每百万)', render: (_, r) => [r.options.input_price, '/', r.options.output_price, r.options.currency].join(' ') },
        { title: '状态', render: (_, r) => <Tag color={r.enabled ? 'green' : 'default'}>{r.enabled ? '已启用' : '已停用'}</Tag> },
        { title: '操作', width: 180, render: (_, r) => <Space>
          <Button onClick={() => edit(r)}>编辑</Button>
          <Button disabled={!r.enabled || !capabilities.some(c => c.value === (r.options.capability || 'text'))}
            onClick={() => { setProbe(r); setError(''); setNotice('') }}>测试连接</Button>
        </Space> },
      ]} />
    </Space>
    <Modal title="确认测试连接" open={!!probe} onCancel={() => { if (!busy) { setProbe(null); setError('') } }}
      onOk={test} okText="确认测试" cancelText="取消" confirmLoading={busy} >
      <p>{probe?.name} · {probe?.model_name}</p>
      <p style={{ overflowWrap: 'anywhere' }}>{probe?.base_url}</p>
      <p>仅发送固定短句「Reply only OK」。文本输出上限 512 Token，不占用平台预算，供应商可能按实际用量收费。</p>
      {error && <Alert type="error" title={error} />}
    </Modal>
    <Modal forceRender centered width={1000} title={editing ? '编辑模型连接' : '添加模型连接'} open={open} onCancel={() => { if (!busy) { setOpen(false); form.resetFields() } }} footer={null} closable={!busy}>
      <Form className="connection-editor" form={form} layout="vertical" onFinish={save} disabled={busy}>
        {error && <Alert type="error" title={error} />}
        <div className="connection-fields">
          {!editing && <Form.Item label="服务商预设" extra="切换时会重置地址、模型、密钥和价格。">
            <Select key={String(open)} defaultValue={0} options={presets.map((p, value) => ({ label: p.label, value }))} onChange={applyPreset} />
          </Form.Item>}
          <Form.Item name="name" label="连接名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name="model_name" label="模型 ID" extra="以供应商账号可用的模型 ID 为准。" rules={[{ required: true, whitespace: true }]}><Input maxLength={200} /></Form.Item>
        </div>
        <div className="connection-fields">
          <Form.Item name="base_url" label="API 基础地址（HTTPS）" extra={url?.includes('{WorkspaceId}') ? '请替换 {WorkspaceId} 为百炼业务空间 ID，其他地区请粘贴控制台地址。' : '仅填可信基础地址，无需追加具体接口路径。'}
            rules={[{ required: true }, { type: 'url', pattern: /^https:\/\/[^{}?#@\s]+$/, message: '请填写完整的 HTTPS 基础地址' }]}><Input maxLength={500} /></Form.Item>
          <Form.Item name="api_key" label={needsKey ? 'API Key（新建或更换地址时必填）' : '替换 API Key（留空保留原密钥）'} rules={needsKey ? [{ required: true, whitespace: true }] : []}><Input.Password autoComplete="new-password" maxLength={4096} /></Form.Item>
        </div>
        <div className="connection-fields">
          <Form.Item name={['options', 'capability']} label="能力类型" rules={[{required:true}]}><Select options={capabilities} /></Form.Item>
          <Form.Item name={['options', 'currency']} label="计价币种" rules={[{required:true}, {validator: (_, value) =>
            policy?.daily_limit && policy.currency !== value ? Promise.reject(new Error('须与预算币种一致')) : Promise.resolve()}]}><Select options={[{ value: 'CNY', label: '人民币' }, { value: 'USD', label: '美元' }]} /></Form.Item>
          <Form.Item name={['options', 'input_price']} label="输入价格 / 百万 Token" rules={[{required:true}]}><InputNumber min={0} max={100000} /></Form.Item>
          {!embedding && <Form.Item name={['options', 'output_price']} label="输出价格 / 百万 Token" rules={[{required:true}]}><InputNumber min={0} max={100000} /></Form.Item>}
        </div>
        <p className="connection-hint">按团队币种 {policy?.currency} 填写单价，其他币种请先换算。仅测试连接时，单价可保留为 0。</p>
        <div className="connection-actions">
          <Form.Item name="enabled" valuePropName="checked"><Switch aria-label="启用连接" /></Form.Item>
          <span>启用连接</span>
          <span className="connection-hint">修改连接后需重新测试关联的 Agent。</span>
          <Button htmlType="submit" type="primary" loading={busy}>保存连接</Button>
        </div>
      </Form>
    </Modal>
  </Card>
}
