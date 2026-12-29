import { useEffect, useState } from 'react'
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag } from 'antd'
import { api, type SourceConfig, type SourceInput, type CollectionRun } from '../../api'
import { boards, sections } from './boards'

export default function SourceSettings() {
  const [rows, setRows] = useState<SourceConfig[]>([])
  const [logs, setLogs] = useState<CollectionRun[]>([])
  const [selected, setSelected] = useState<SourceConfig | null>(null)
  const [editing, setEditing] = useState<SourceConfig | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<SourceInput>()
  async function refresh() { setRows(await api.sources()) }
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  const pending = logs.some(row => row.status === 'queued' || row.status === 'running')
  useEffect(() => {
    if (!selected || !pending) return
    const timer = window.setInterval(() => { api.sourceRuns(selected.id).then(setLogs).catch(e => setError(e.message)) }, 3000)
    return () => window.clearInterval(timer)
  }, [selected?.id, pending])
  async function action(fn: () => Promise<unknown>) { setBusy(true); setError(''); try { await fn(); await refresh() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  function edit(row: SourceConfig | null) {
    setEditing(row)
    form.resetFields()
    const adapter = Object.keys(boards).find(key => !rows.some(source => source.adapter === key)) ?? 'ithome_daily'
    form.setFieldsValue(row || { name: boards[adapter], adapter, interval_minutes: 60, enabled: false, authorization_note: '' })
    setOpen(true)
  }
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Alert type="info" showIcon title="栏目采集有正文的文章，热榜仅采集近 72 小时的上榜图文。可调整频率或关闭定时执行。"
      description="新闻栏目取近 14 天，家庭与亲子取近 90 天，情感专栏筛选近 4 年的关系类参考文章。按原始发布日期展示。" />
    {error && <Alert type="error" title={error} />}
    <Card title="采集来源" extra={<Space wrap>
      {Object.keys(sections).some(key => !rows.some(r => r.adapter === key)) && <Button disabled={busy} onClick={() => Modal.confirm({
        title:'补齐并启用文章栏目？', content:'只添加尚未配置的栏目，按 1–24 小时间隔采集。已有开关保持不变。不会调用写作模型。',
        onOk:() => action(() => api.enableSections()),
      })}>启用缺失栏目</Button>}
      <Button type="primary" onClick={() => edit(null)}>添加来源</Button>
    </Space>}>
      <Table rowKey="id" dataSource={rows} scroll={{ x: 800 }} columns={[
        { title: '名称', dataIndex: 'name' },
        { title: '榜单或栏目', render: (_, row) => boards[row.adapter] || '历史来源' },
        { title: '间隔', render: (_, row) => `${row.interval_minutes} 分钟` },
        { title: '调度', render: (_, row) => <Tag>{!row.can_collect ? '已停用' : row.enabled ? '定时采集中' : '仅手动'}</Tag> },
        { title: '下次执行', render: (_, row) => row.can_collect && row.enabled ? new Date(row.next_run_at).toLocaleString() : '—' },
        { title: '操作', render: (_, row) => <Space>
          {row.can_collect && <><Button disabled={busy} onClick={() => edit(row)}>编辑</Button>
            <Button disabled={busy} onClick={() => action(async () => { await api.runSource(row.id); setLogs(await api.sourceRuns(row.id)); setSelected(row) })}>立即采集</Button></>}
          <Button onClick={() => action(async () => { setLogs(await api.sourceRuns(row.id)); setSelected(row) })}>日志</Button>
        </Space> },
      ]} />
    </Card>
    {selected && <Card title={`${selected.name} · 最近执行记录`}><Table rowKey="id" dataSource={logs} columns={[{ title: '时间', render: (_, row) => new Date(row.created_at).toLocaleString() }, { title: '配置版本', dataIndex: 'source_revision' }, { title: '触发方式', render: (_, row) => row.trigger === 'scheduled' ? '定时' : '手动' }, { title: '结果', render: (_, row) => ({ queued: '排队中', running: '采集中', succeeded: '成功', empty: '暂无符合条件的文章', failed: '失败', stale: '配置已变化', blocked: '受阻 / 待接入' }[row.status] || row.status) }, { title: '说明', dataIndex: 'summary' }]} /></Card>}
    <Modal title={editing ? '编辑来源' : '添加来源'} open={open} onCancel={() => { if (!busy) setOpen(false) }} footer={null}>
      <Form form={form} layout="vertical" onFinish={values => action(async () => { await api.saveSource({ ...values, industry: '通用', keywords: [], revision: editing?.revision || 0 }, editing?.id); setOpen(false) })}>
        <Form.Item name="adapter" label="榜单或栏目" rules={[{ required: true }]}>
          <Select options={Object.entries(boards).map(([value, label]) => ({ value, label }))} onChange={key => {
            if (!form.getFieldValue('name') || Object.values(boards).includes(form.getFieldValue('name'))) {
              form.setFieldValue('name', boards[key])
            }
          }} />
        </Form.Item>
        <Form.Item name="name" label="来源名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name="interval_minutes" label="调度间隔（分钟）" rules={[{ required: true }]}><InputNumber min={15} max={1440} /></Form.Item>
        <Form.Item name="authorization_note" label="授权范围与待办说明"><Input.TextArea rows={4} maxLength={3000} /></Form.Item>
        <Form.Item name="enabled" label="启用定时执行" valuePropName="checked"><Switch /></Form.Item>
        <Button htmlType="submit" type="primary" loading={busy}>保存来源</Button>
      </Form>
    </Modal>
  </Space>
}
