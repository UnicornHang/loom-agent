import { useState } from 'react'
import { Alert, App, Button, Form, Input, Modal, Space } from 'antd'
import { WechatOutlined } from '@ant-design/icons'
import { api, type WechatAccount } from '../../api'

export default function WechatSettings({ onChange }: {onChange?: () => void}) {
  const { message, modal } = App.useApp()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<WechatAccount | null>(null)
  const [form] = Form.useForm<{account_name:string; account_id:string; secret?:string}>()
  const id = Form.useWatch('account_id', form)
  const reuse = !!current && current.account_id === id?.trim()
  async function show() {
    setBusy(true); setError('')
    try {
      const account = await api.wechatAccount()
      setCurrent(account)
      setOpen(true)
    } catch (e) { void message.error((e as Error).message) }
    finally { setBusy(false) }
  }
  async function save(values: {account_name:string; account_id:string; secret?:string}) {
    setBusy(true); setError('')
    try {
      await api.saveWechatAccount({...values, revision: current?.revision || ''})
      form.resetFields()
      setOpen(false)
      void message.success('微信凭据验证通过，已保存公众号设置')
      onChange?.()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  function disconnect(account: WechatAccount) {
    modal.confirm({ title: '断开「' + account.account_name + '」？',
      content: '将移除本团队在工作台保存的凭据。微信后台的素材和草稿会保留，已提交的请求仍可能完成。',
      okText: '断开连接', okButtonProps: {danger:true}, cancelText: '保留',
      onOk: async () => {
        setBusy(true)
        try {
          await api.disconnectWechat(account.revision)
          setOpen(false); onChange?.()
          void message.success('已断开公众号')
        } catch (e) { setError((e as Error).message) }
        finally { setBusy(false) }
      },
    })
  }
  return <>
    <Button icon={<WechatOutlined />} onClick={show} loading={busy && !open}>公众号设置</Button>
    <Modal title="公众号设置" open={open} destroyOnHidden closable={!busy} onCancel={() => !busy && setOpen(false)}
      footer={<Space wrap>
        {current && <Button danger type="text" disabled={busy} onClick={() => disconnect(current)}>断开连接</Button>}
        <Button disabled={busy} onClick={() => setOpen(false)}>取消</Button>
        <Button type="primary" loading={busy} onClick={() => form.submit()}>{current && !reuse ? '验证并更换账号' : '验证并保存'}</Button>
      </Space>}>
      <p>每个团队可连接一个公众号。仅管理员可以配置和存稿，最终发布在微信公众平台完成。</p>
      <Form form={form} layout="vertical" clearOnDestroy initialValues={current || {}} disabled={busy} onFinish={save}>
        <Form.Item label="公众号显示名" name="account_name" rules={[{required:true, whitespace:true, message:'请填写公众号名称'}]}>
          <Input maxLength={80} placeholder="用于预览和核对存稿目标" />
        </Form.Item>
        <Form.Item label="AppID" name="account_id" rules={[{required:true, pattern:/^[A-Za-z0-9_-]{3,64}$/, message:'请填写公众号 AppID'}]}>
          <Input maxLength={64} placeholder="公众号开发者 ID" autoComplete="off" />
        </Form.Item>
        <Form.Item label="AppSecret" name="secret" rules={[{required:!reuse, whitespace:true, message:'请填写此账号的 AppSecret'}]}>
          <Input.Password maxLength={256} autoComplete="new-password" placeholder={reuse ? '留空沿用已加密保存的密钥' : '公众号开发者密码'} />
        </Form.Item>
      </Form>
      {current && !reuse && <Alert type="warning" title={'验证通过后将替换当前公众号「' + current.account_name + '」'} />}
      <p>验证会向微信请求访问凭据，不会上传文章。请检查服务器 IP 白名单以及素材和草稿接口权限。</p>
      {error && <Alert type="error" title={error} />}
    </Modal>
  </>
}
