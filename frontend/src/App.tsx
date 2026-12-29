import { workspaceRoute } from './workspaceRoute'
import { Button, Input, Select, Form, Table, Timeline, Alert, Space, Modal as AntModal, Empty as AntEmpty } from 'antd'
import { startTransition, useEffect, useMemo, useState } from 'react'
import { api, ApiError, type AgentEvent, type Hotspot, type TopicChoice, type Product, type ProductGroup, type User, type Workflow } from './api'
import AdminPanel from './features/admin/AdminPanel'
import ProductImages from './features/products/ProductImages'
import ProductEditor from './features/products/ProductEditor'
import LoginScreen from './features/auth/LoginScreen'
import AgentSettings from './features/agents/AgentSettings'
import WorkspacePanel from './features/workflows/WorkspacePanel'
import WorkflowEntry from './features/workflows/WorkflowEntry'
import ContentLibrary from './features/contents/ContentLibrary'
import { initialBrief } from './features/wechat/WritingBrief'
import WechatSettings from './features/wechat/WechatSettings'
import SourceSettings from './features/sources/SourceSettings'
import AuditLog from './features/admin/AuditLog'
import HotspotFeed from './features/hotspots/HotspotFeed'
import WorkspaceHeader, { type Page } from './WorkspaceHeader'

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

function isFeedItem(item: Hotspot) {
  return item.content_type === 'article' || item.source_kind === 'manual'
}

export default function App() {
  const [path, setPath] = useState(() => window.location.pathname)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [imageProduct, setImageProduct] = useState<Product | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const route = workspaceRoute(path, user?.role === 'admin')
  const { page, workflow: selectedWorkflow } = route
  const [authLoading, setAuthLoading] = useState(true)
  const [products, setProducts] = useState<Product[]>([])
  const [groups, setGroups] = useState<ProductGroup[]>([])
  const [hotspots, setHotspots] = useState<Hotspot[]>([])
  useEffect(() => {
    if (!user || page !== 'hotspots') return
    const timer = window.setInterval(() => { void refreshHotspots() }, 30000)
    return () => window.clearInterval(timer)
  }, [page, user?.id])
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showProductForm, setShowProductForm] = useState(false)
  const [showHotspotForm, setShowHotspotForm] = useState(false)
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [passwordDraft, setPasswordDraft] = useState({ current_password: '', new_password: '' })
  const [productDraft, setProductDraft] = useState({ sku: '', name: '', category: '', description: '', group_id: '' })
  const [hotspotDraft, setHotspotDraft] = useState({ title: '', summary: '', content_type: 'article' as Hotspot['content_type'], source_url: '', industry: '自动判断' })

  async function refreshHotspots() {
    try {
      const next = await api.hotspots(true)
      // The full workspace refresh also includes older sources used by workflow titles.
      startTransition(() => {
        setHotspots(previous => {
          const feed = previous.filter(isFeedItem)
          if (feed.length === next.length && JSON.stringify(feed) === JSON.stringify(next)) return previous
          return next.concat(previous.filter(item => !isFeedItem(item)))
        })
      })
      setError('')
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null)
      else setError(`热点加载失败：${(e as Error).message}`)
    }
  }

  async function refresh() {
    const results = await Promise.allSettled([
      api.health().then(health => setConnected(health.status === 'ok')),
      api.products().then(setProducts),
      api.hotspots().then(setHotspots),
      api.workflows().then(setWorkflows),
      api.groups().then(g => {
        setGroups(g)
        setProductDraft(current => ({ ...current, group_id: current.group_id || g[0]?.id || '' }))
      }),
    ])
    const failed = results.find(result => result.status === 'rejected')
    if (failed?.status === 'rejected') {
      if (failed.reason instanceof ApiError && failed.reason.status === 401) setUser(null)
      else setError(failed.reason instanceof Error ? failed.reason.message : '部分数据加载失败，请重试')
    } else setError('')
  }

  useEffect(() => {
    void api.me().then(me => { setUser(me); void refresh() }).catch(() => setUser(null)).finally(() => setAuthLoading(false))
  }, [])
  useEffect(() => {
    const expireSession = () => {
      setUser(null)
      setProducts([]); setHotspots([]); setWorkflows([]); setGroups([])
      setEvents([])
      setShowProductForm(false); setShowHotspotForm(false); setShowPasswordForm(false)
    }
    window.addEventListener('loom:unauthorized', expireSession)
    return () => window.removeEventListener('loom:unauthorized', expireSession)
  }, [])
  useEffect(() => {
    if (authLoading) return
    function syncLocation() {
      const { pathname, search } = window.location
      const target = pathname === '/login' ? new URLSearchParams(search).get('next') || '/' : pathname
      const url = user ? workspaceRoute(target, user.role === 'admin').url : '/login'
      if (pathname !== url) window.history.replaceState(null, '', url)
      setPath(url)
    }
    syncLocation()
    window.addEventListener('popstate', syncLocation)
    return () => window.removeEventListener('popstate', syncLocation)
  }, [authLoading, user])
  useEffect(() => {
    setEvents([])
    if (!user || !selectedWorkflow) return
    let active = true
    void api.events(selectedWorkflow).then(rows => { if (active) setEvents(rows) })
      .catch(e => { if (active) setError((e as Error).message) })
    return () => { active = false }
  }, [selectedWorkflow, user?.id])

  const selected = useMemo(() => workflows.find(w => w.id === selectedWorkflow), [workflows, selectedWorkflow])
  const selectedHotspot = hotspots.find(h => h.id === selected?.hotspot_id)

  async function submitProduct(event: React.FormEvent) {
    event.preventDefault(); setBusy(true)
    try { await api.createProduct(productDraft); setProductDraft({ sku: '', name: '', category: '', description: '', group_id: groups[0]?.id || '' }); setShowProductForm(false); await refresh() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function assignProductGroup(productId: string, groupId: string) {
    try { await api.assignProductGroup(productId, groupId); await refresh() }
    catch (e) { setError((e as Error).message) }
  }
  async function submitHotspot(event: React.FormEvent) {
    event.preventDefault(); setBusy(true)
    try { await api.createHotspot({ ...hotspotDraft, source_url: hotspotDraft.source_url || null }); setHotspotDraft({ title: '', summary: '', content_type: 'article', source_url: '', industry: '自动判断' }); setShowHotspotForm(false); await refresh() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function startWorkflow(hotspotId: string, topic?: TopicChoice) {
    setBusy(true)
    try {
      const item = hotspots.find(h => h.id === hotspotId)
      const wechat = item && item.content_type !== 'video' ? { ...initialBrief, category: item.category } : undefined
      const workflow = await api.createWorkflow(hotspotId, topic, wechat)
      await refresh()
      openWorkflow(workflow.id)
    }
    catch (e) {
      if (topic) throw e
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  function navigate(next: Page) {
    // Login already loads the feed as part of the workspace refresh.
    if (next === 'hotspots' && page !== next) void refreshHotspots()
    go('/' + next)
  }

  const [freshWorkflow, setFreshWorkflow] = useState('')
  useEffect(() => {
    if (!selectedWorkflow) setFreshWorkflow('')
  }, [selectedWorkflow])

  function openWorkflow(id: string, fresh = false) {
    setFreshWorkflow(fresh ? id : '')
    go('/workflows/' + id)
  }

  function go(target: string) {
    const { url } = workspaceRoute(target, user?.role === 'admin')
    if (url === window.location.pathname || window.location.pathname === '/login') return
    window.history.pushState(null, '', url)
    setPath(url)
  }

  async function login(username: string, password: string) {
    const loggedIn = await api.login(username, password)
    setUser(loggedIn)
    await refresh()
  }

  async function logout() {
    try { await api.logout() } finally { setUser(null); setProducts([]); setHotspots([]); setWorkflows([]); setGroups([]) }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setBusy(true)
    try { await api.changePassword(passwordDraft.current_password, passwordDraft.new_password); setShowPasswordForm(false); setPasswordDraft({ current_password: '', new_password: '' }); setUser(null) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  if (authLoading) return <div className="auth-loading">正在检查登录状态…</div>
  if (!user) return <LoginScreen onLogin={login}/>

  return <div className="shell">
    <WorkspaceHeader page={page} user={user} connected={connected} onNavigate={navigate}
      onPassword={() => setShowPasswordForm(true)} onLogout={() => void logout()} />
    <main className="main">
      {error && <div className="error-banner"><span>{error}</span><Button onClick={() => { setError(''); void refresh() }}>重试</Button></div>}
      <div className="content">
        {page === 'hotspots' && <>
          <PageHeading eyebrow="DISCOVERY / 01" title="热点信息大厅" intro="从新闻事件或家庭争议中选题，核对原文后写成公众号文章。"
            action={<Space><Button onClick={() => void refreshHotspots()}>刷新列表</Button><Button className="primary" onClick={() => setShowHotspotForm(true)}>＋ 添加内容</Button></Space>} />
          <HotspotFeed hotspots={hotspots} busy={busy} admin={user.role === 'admin'} onRefresh={refreshHotspots}
            onWritten={async id => { await refresh(); openWorkflow(id, true) }}
            onCreate={['admin', 'creator'].includes(user.role) ? startWorkflow : undefined} />
        </>}
        {page === 'entry' && !selectedWorkflow && <>{['admin', 'creator'].includes(user.role) ? <WorkflowEntry onCreated={id => { void refresh().then(() => { openWorkflow(id, true) }) }} /> : <Alert type="info" title="当前账号没有创建工作流权限" />}</>}
        {selectedWorkflow && (selected ?
          <WorkspacePanel key={selected.id} fresh={selected.id === freshWorkflow} workflowId={selected.id}
            name={selectedHotspot?.title || '创作详情'} onBack={() => navigate('entry')}
            onChange={() => { void refresh(); void api.events(selected.id).then(setEvents) }}
            history={<Timeline items={events.map(e => ({ content: <><strong>{e.title}</strong><p>{e.summary}</p><small>{formatDate(e.created_at)}</small></> }))} />} />
          : <Alert type="info" title="正在读取创作记录，请确认该记录存在且有权访问。" />)}
        {page === 'products' && <><PageHeading eyebrow="CATALOG / 03" title="产品库" intro="这里只显示你有权查看的产品。产品资料是后续推荐与创作的事实依据。" action={['admin', 'product_manager'].includes(user.role) ? <Button className="primary" onClick={() => setShowProductForm(true)}>＋ 新建产品</Button> : undefined}/><div className="list-header"><span>可见产品</span><small>{products.length} 个 SKU</small></div><Table<Product> rowKey="id" dataSource={products} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: '产品', dataIndex: 'name' }, { title: 'SKU', dataIndex: 'sku' }, { title: '品类', dataIndex: 'category' }, { title: '分组', render: (_, p) => user.role === 'admin' ? <Select style={{ minWidth: 140 }} value={p.group_id || undefined} placeholder="未分组" options={groups.map(g => ({ value: g.id, label: g.name }))} onChange={value => void assignProductGroup(p.id, value)}/> : groups.find(g => g.id === p.group_id)?.name || '未分组' }, { title: '状态', dataIndex: 'status' }, { title: '维护', render: (_, p) => ['admin', 'product_manager'].includes(user.role) ? <Button type="link" onClick={() => setEditingProduct(p)}>编辑资料</Button> : '只读' }, { title: '素材', render: (_, p) => <Button type="link" onClick={() => setImageProduct(p)}>产品图片</Button> }]}/></>}
        {page === 'sources' && <><PageHeading eyebrow="SOURCES / 06" title="采集来源" intro="管理热门图文榜单、定时采集与执行记录。" />{user.role === 'admin' ? <SourceSettings /> : <Alert type="info" title="采集来源由管理员维护" />}</>}
        {page === 'contents' && <><PageHeading eyebrow="CONTENTS / 05" title="稿件库" intro="查看已保存的版本，打开文章可预览并存入公众号草稿箱。" action={user.role === 'admin' && <WechatSettings />} /><ContentLibrary canEdit={['admin', 'creator'].includes(user.role)} /></>}
        {page === 'agents' && <><PageHeading eyebrow="AGENTS / 04" title="Agent 配置" intro="公众号写稿只需发布「文章创作」并设置模型和预算。热点分析、内容审核按需启用。"/>{user.role === 'admin' ? <AgentSettings tab={route.tab} agent={route.agent} onNavigate={go} /> : <Alert type="info" title="Agent 全局配置由管理员维护" />}</>}
        {page === 'logs' && <><PageHeading eyebrow="ACTIVITY / 05" title="运行日志" intro="查看工作流创建与 Agent 执行过程。"/>{user.role === 'admin' && <AuditLog />}<div className="list-header"><span>事件</span><small>按工作流查看</small></div><WorkflowList workflows={workflows} hotspots={hotspots} onOpen={id => { openWorkflow(id) }}/></>}
        {page === 'settings' && user.role === 'admin' && <><PageHeading eyebrow="ACCESS / 06" title="成员与授权" intro="创建成员、建立产品分组，并决定各成员可见的产品范围。"/><AdminPanel currentUserId={user.id} onGroupsChanged={() => { void refresh() }}/></>}
      </div>
    </main>
    {editingProduct && <ProductEditor product={editingProduct} onClose={() => setEditingProduct(null)} onSaved={() => void refresh()} />}
    {imageProduct && <Modal title={`${imageProduct.name} · 产品图片`} onClose={() => setImageProduct(null)}><ProductImages productId={imageProduct.id} writable={["admin", "product_manager"].includes(user.role)}/></Modal>}
    {showProductForm && <Modal title="新建产品" onClose={() => setShowProductForm(false)}><Form onSubmitCapture={submitProduct} className="form"><label>产品分组<Select  value={productDraft.group_id} onChange={e => setProductDraft({ ...productDraft, group_id: e })}><Select.Option value="">选择分组</Select.Option>{groups.map(group => <Select.Option key={group.id} value={group.id}>{group.name}</Select.Option>)}</Select></label>{!groups.length && <p className="form-help">请先由管理员在“成员与授权”中创建产品分组。</p>}<label>产品名称<Input required value={productDraft.name} onChange={e => setProductDraft({ ...productDraft, name: e.target.value })} placeholder="例如：开放式蓝牙耳机"/></label><label>SKU<Input required value={productDraft.sku} onChange={e => setProductDraft({ ...productDraft, sku: e.target.value })} placeholder="例如：EAR-001"/></label><label>品类<Input required value={productDraft.category} onChange={e => setProductDraft({ ...productDraft, category: e.target.value })} placeholder="例如：耳机"/></label><label>产品描述<Input.TextArea value={productDraft.description} onChange={e => setProductDraft({ ...productDraft, description: e.target.value })} placeholder="填写已核实的产品资料"/></label><div className="form-actions"><Button htmlType="button" className="ghost" onClick={() => setShowProductForm(false)}>取消</Button><Button htmlType="submit" className="primary" disabled={busy || !productDraft.group_id}>保存产品</Button></div></Form></Modal>}
    {showHotspotForm && <Modal title="添加内容灵感" onClose={() => setShowHotspotForm(false)}><Form onSubmitCapture={submitHotspot} className="form"><label>标题<Input required value={hotspotDraft.title} onChange={e => setHotspotDraft({ ...hotspotDraft, title: e.target.value })} placeholder="这条内容讲了什么？"/></label><label>内容类型<Select value={hotspotDraft.content_type} onChange={e => setHotspotDraft({ ...hotspotDraft, content_type: e as Hotspot['content_type'] })}><Select.Option value="article">图文</Select.Option><Select.Option value="video">视频</Select.Option><Select.Option value="text">纯文字</Select.Option></Select></label><label>原文链接<Input value={hotspotDraft.source_url} onChange={e => setHotspotDraft({ ...hotspotDraft, source_url: e.target.value })} placeholder="https://..."/></label><label>摘要<Input.TextArea value={hotspotDraft.summary} onChange={e => setHotspotDraft({ ...hotspotDraft, summary: e.target.value })} placeholder="写下值得借鉴的角度；生成前仍需提供可用素材"/></label><div className="form-actions"><Button htmlType="button" className="ghost" onClick={() => setShowHotspotForm(false)}>取消</Button><Button htmlType="submit" className="primary" disabled={busy}>添加内容</Button></div></Form></Modal>}
    {showPasswordForm && <Modal title="修改密码" onClose={() => setShowPasswordForm(false)}><Form onSubmitCapture={changePassword} className="form"><label>当前密码<Input type="password" autoComplete="current-password" required value={passwordDraft.current_password} onChange={e => setPasswordDraft({ ...passwordDraft, current_password: e.target.value })}/></label><label>新密码<Input type="password" autoComplete="new-password" required minLength={12} value={passwordDraft.new_password} onChange={e => setPasswordDraft({ ...passwordDraft, new_password: e.target.value })} placeholder="至少 12 位"/></label><div className="form-actions"><Button htmlType="button" className="ghost" onClick={() => setShowPasswordForm(false)}>取消</Button><Button htmlType="submit" className="primary" disabled={busy}>修改并重新登录</Button></div></Form></Modal>}
  </div>
}

function PageHeading({ eyebrow, title, intro, action }: { eyebrow: string; title: string; intro: string; action?: React.ReactNode }) { return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{intro}</p></div>{action}</div> }
function Empty({ title, body }: { title: string; body: string }) { return <AntEmpty description={<><strong>{title}</strong><p>{body}</p></>}/> }
function WorkflowList({ workflows, hotspots, onOpen }: { workflows: Workflow[]; hotspots: Hotspot[]; onOpen: (id: string) => void }) { return <Table rowKey="id" dataSource={workflows} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: '还没有工作流，请从热点大厅开始创作。' }} columns={[{ title: '工作流', render: (_, w) => hotspots.find(h => h.id === w.hotspot_id)?.title || '工作流' }, { title: '创建时间', render: (_, w) => formatDate(w.created_at) }, { title: '操作', render: (_, w) => <Button type="link" onClick={() => onOpen(w.id)}>打开</Button> }]}/> }
function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) { return <AntModal title={title} open onCancel={onClose} footer={null} destroyOnHidden>{children}</AntModal> }
