import { useState } from 'react'
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Space } from 'antd'
import { api } from '../../api'

export default function NoteImport({ onImported }: { onImported: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm()
  const { message } = App.useApp()
  async function submit(notes: unknown[]) {
    setBusy(true)
    setError('')
    try {
      const result = await api.importNotes(notes)
      message.success(`已新增 ${result.inserted} 篇，更新 ${result.updated} 篇`)
      form.resetFields()
      setOpen(false)
      await onImported()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function readFile(file: File) {
    if (file.size > 2_000_000) { setError('文件不能超过 2 MB'); return }
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data) || !data.length || data.length > 50) {
        setError('请选择包含 1 至 50 篇笔记的 JSON 数组文件')
        return
      }
      await submit(data)
    } catch { setError('文件读取失败，请检查 JSON 格式') }
  }
  return <>
    <Button type="primary" onClick={() => { setError(''); setOpen(true) }}>导入授权笔记</Button>
    <Modal title="导入小红书图文" open={open} onCancel={() => setOpen(false)} closable={!busy} mask={{ closable: false }}
      confirmLoading={busy} onOk={() => form.submit()} okText="导入笔记" cancelButtonProps={{ disabled: busy }}>
      <p>请仅导入有权使用的笔记。相同笔记链接会更新原记录，首张图片用作封面。</p>
      {error && <Alert type="error" title={error} />}
      <Form form={form} layout="vertical" disabled={busy} onFinish={values => submit([{ ...values,
        metrics: Object.fromEntries(Object.entries(values.metrics || {}).filter(([, count]) => count != null)),
        image_urls: (values.image_urls || '').split(/\s+/).filter(Boolean) }])}>
        <Form.Item label="笔记原始链接" name="source_url" rules={[{ required: true, type: 'url' }]}>
          <Input placeholder="https://www.xiaohongshu.com/explore/…" /></Form.Item>
        <Form.Item label="标题" name="title" rules={[{ required: true, whitespace: true }]}><Input maxLength={300} /></Form.Item>
        <Form.Item label="作者" name="author"><Input maxLength={150} /></Form.Item>
        <Form.Item label="正文" name="body" rules={[{ required: true, whitespace: true }]}><Input.TextArea rows={5} maxLength={100000} /></Form.Item>
        <Form.Item label="图片链接（每行一张，1 至 30 张）" name="image_urls" rules={[{ required: true, whitespace: true, message: '请提供至少一张笔记配图' }]}><Input.TextArea rows={2} placeholder="支持小红书 xhscdn.com 图片链接" /></Form.Item>
        <Form.Item label="标签" name="tags"><Select mode="tags" tokenSeparators={['，', ',']} /></Form.Item>
        <Space wrap>
          {Object.entries({ like: '点赞', favorite: '收藏', reply: '评论', share: '分享' }).map(([key, label]) =>
            <Form.Item key={key} name={['metrics', key]} label={label}><InputNumber min={0} precision={0} /></Form.Item>)}
        </Space>
      </Form>
      <details><summary>批量导入 JSON 文件</summary>
        <p>选择文件后立即导入。数组内每条需含 title、source_url、body 和非空的 image_urls 数组，可附 author、published_at（含时区）、tags 和 metrics（like、favorite、reply、share）。最多 50 条，2 MB。</p>
        <input type="file" disabled={busy} accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void readFile(file)
        }} />
      </details>
    </Modal>
  </>
}
