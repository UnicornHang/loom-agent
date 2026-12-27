import { useRef, useState } from 'react'
import { Alert, Button, Checkbox, Form, Input, Segmented } from 'antd'
import { ArrowRightOutlined, FileTextOutlined, LinkOutlined, PictureOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { api } from '../../api'
import ProductionLine, { type MaterialType } from './ProductionLine'

type Entry = {
  title: string
  material: string
  content_type: MaterialType
  source_url?: string
  industry: string
  rights_confirmed: boolean
}

const formats = [
  { value: 'text', label: '纯文字', icon: <FileTextOutlined /> },
  { value: 'article', label: '图文笔记', icon: <PictureOutlined /> },
  { value: 'video', label: '视频', icon: <VideoCameraOutlined /> },
]

export default function WorkflowEntry({ onCreated }: { onCreated: (id: string) => void }) {
  const key = useRef(crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<Entry>()
  const type = Form.useWatch('content_type', { form, preserve: true }) || 'article'
  const material = Form.useWatch('material', { form, preserve: true }) || ''
  async function submit(values: Entry) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const result = await api.enterWorkflow({ ...values, source_url: values.source_url || null }, key.current)
      onCreated(result.id)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <ProductionLine type={type} busy={busy}>
    <Form form={form} layout="vertical" onFinish={submit} initialValues={{ content_type: 'article', industry: '3C', rights_confirmed: false }}
      className="factory-console" disabled={busy} requiredMark={false}>
      <div className="factory-console-head">
        <Form.Item name="content_type" noStyle>
          <Segmented aria-label="参考类型" options={formats} />
        </Form.Item>
      </div>
      {error && <Alert type="error" showIcon title={error} />}
      <div className="factory-fields">
        <div className="factory-meta">
          <Form.Item name="title" label="创作标题" rules={[{ required: true, whitespace: true, message: '请填写创作标题' }]}>
            <Input maxLength={300} placeholder="给这次创作起个标题" />
          </Form.Item>
          <Form.Item name="industry" label="行业" rules={[{ required: true, whitespace: true, message: '请填写行业' }]}>
            <Input maxLength={100} placeholder="例如 3C、家居" />
          </Form.Item>
        </div>
        <Form.Item className="factory-source" name="source_url" label="参考链接（可选）" rules={[{ type: 'url', message: '请填写完整网址' }]}>
          <Input prefix={<LinkOutlined />} maxLength={1000} placeholder="仅作来源记录，不会抓取正文" />
        </Form.Item>
        <div className="factory-material">
          <span className="factory-count">{material.length.toLocaleString()} / 100,000</span>
          <Form.Item name="material" label={type === 'video' ? '视频文字稿' : '参考正文'}
            rules={[{ required: true, min: 20, transform: (v?:string) => v?.trim(), message: '请填写至少 20 字有效素材' }]}>
            <Input.TextArea maxLength={100000} placeholder={type === 'video' ? '粘贴台词、旁白和必要的画面描述，至少 20 字…' : '粘贴有权使用的参考素材，至少 20 字…'} />
          </Form.Item>
        </div>
      </div>
      <div className="factory-submit">
        <Form.Item name="rights_confirmed" valuePropName="checked" rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('请先确认素材使用权限')) }]}>
          <Checkbox>我确认有权将上述素材用于本次分析与创作</Checkbox>
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>进入创作 <ArrowRightOutlined /></Button>
      </div>
    </Form>
  </ProductionLine>
}
