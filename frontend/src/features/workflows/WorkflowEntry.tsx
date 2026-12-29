import { useRef, useState } from 'react'
import { Alert, Button, Checkbox, Form, Input, Select } from 'antd'
import { ArrowRightOutlined, FileTextOutlined, LinkOutlined, PictureOutlined, VideoCameraOutlined, WechatOutlined } from '@ant-design/icons'
import { WritingBrief, initialBrief } from '../wechat/WritingBrief'
import { api } from '../../api'
import ProductionLine, { type MaterialType } from './ProductionLine'

type Entry = {
  title: string
  material: string
  content_type: MaterialType | 'wechat'
  source_url?: string
  industry: string
  rights_confirmed: boolean
}

const formats = [
  { value: 'wechat', label: '公众号', icon: <WechatOutlined /> },
  { value: 'text', label: '纯文字', icon: <FileTextOutlined /> },
  { value: 'article', label: '图文笔记', icon: <PictureOutlined /> },
  { value: 'video', label: '视频', icon: <VideoCameraOutlined /> },
]

export default function WorkflowEntry({ onCreated }: { onCreated: (id: string) => void }) {
  const key = useRef(crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<Entry>()
  const [type, setType] = useState<Entry['content_type']>('wechat')
  const [brief, setBrief] = useState(initialBrief)
  const wechat = type === 'wechat'
  const material = Form.useWatch('material', { form, preserve: true }) || ''
  async function submit(values: Entry) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const result = await api.enterWorkflow({ ...values, source_url: values.source_url || null,
        ...(wechat ? { content_type: 'article', wechat: brief, industry: brief.category } : {}) }, key.current)
      onCreated(result.id)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const formatPicker = (
    <Form.Item name="content_type" noStyle>
      <Select aria-label="创作类型" onChange={setType} style={{width: 145}} options={formats.map(item => ({
        value: item.value, label: <>{item.icon} {item.label}</>,
      }))} />
    </Form.Item>
  )
  return <ProductionLine editorial={wechat} type={type === 'wechat' ? 'article' : type} busy={busy}>
    <Form form={form} layout="vertical" onFinish={submit} initialValues={{ content_type: type, industry: '3C', rights_confirmed: false }}
      className={wechat ? "wx-entry" : "factory-console"} disabled={busy} requiredMark={false}>
      {!wechat && <div className="factory-console-head">
        {formatPicker}
      </div>}
      {error && <Alert type="error" showIcon title={error} />}
      <div className={wechat ? 'wx-columns' : ''}>
        <div className="wx-paper">
          <div className={wechat ? 'wx-entry-meta' : 'factory-meta'}>
            <Form.Item name="title" label={wechat ? '新闻事件或参考标题' : '创作标题'} rules={[{ required: true, whitespace: true, message: '请填写标题' }]}>
              <Input maxLength={300} placeholder={wechat ? '填写事件名称或原文标题' : '给这次创作起个标题'} />
            </Form.Item>
            {!wechat && <Form.Item name="industry" label="行业" rules={[{ required: true, whitespace: true, message: '请填写行业' }]}>
              <Input maxLength={100} placeholder="例如 3C、家居" />
            </Form.Item>}
            <Form.Item className="factory-source" name="source_url" label="参考链接（可选）" rules={[{ type: 'url', message: '请填写完整网址' }]}>
              <Input prefix={<LinkOutlined />} maxLength={1000} placeholder="仅记录来源，不抓取正文" />
            </Form.Item>
          </div>
          <div className="factory-material">
            <span className="factory-count">{material.length.toLocaleString()} / 100,000</span>
            <Form.Item name="material" label={type === 'video' ? '视频文字稿' : '参考正文'}
              rules={[{ required: true, min: 20, transform: (v?:string) => v?.trim(), message: '请填写至少 20 字有效素材' }]}>
              <Input.TextArea maxLength={100000} placeholder={type === 'video' ? '粘贴台词、旁白和必要的画面描述，至少 20 字…' : '粘贴有权使用的报道、事件记录或家庭故事，至少 20 字。请保留消息出处和时间，删去不必要的个人信息。'} />
            </Form.Item>
          </div>
        </div>
        <div className="wx-paper wx-brief-panel">
          {wechat && <>
            <div className="town-brief-title"><h2>写作方向</h2>
              {formatPicker}
            </div>
            <WritingBrief value={brief} onChange={setBrief} />
          </>}

          <div className="town-submit">
            <Form.Item name="rights_confirmed" valuePropName="checked" rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('请先确认素材使用权限')) }]}>
              <Checkbox>我确认有权使用上述素材</Checkbox>
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy} disabled={wechat && !brief.category.trim()}>{wechat ? '送往写作工坊' : '进入创作'} <ArrowRightOutlined /></Button>
          </div>
        </div>
      </div>
    </Form>
  </ProductionLine>
}
