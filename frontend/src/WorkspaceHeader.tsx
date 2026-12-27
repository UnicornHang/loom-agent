import { useState } from 'react'
import { Dropdown } from 'antd'
import {
  ApartmentOutlined, AppstoreOutlined, CloudDownloadOutlined, DownOutlined, FileTextOutlined,
  FireOutlined, FormOutlined, KeyOutlined, LogoutOutlined, ProfileOutlined, RobotOutlined,
  SettingOutlined, TeamOutlined, UserOutlined,
} from '@ant-design/icons'
import type { User } from './api'
import './workspace-header.css'

const primaryPages = [
  { key: 'hotspots', label: '热点信息大厅', short: '热点', icon: <FireOutlined /> },
  { key: 'entry', label: '工作流入口', short: '新建', icon: <FormOutlined /> },
  { key: 'workflows', label: '工作流', short: '工作流', icon: <ApartmentOutlined /> },
  { key: 'products', label: '产品库', short: '产品', icon: <AppstoreOutlined /> },
  { key: 'contents', label: '内容创作', short: '内容', icon: <FileTextOutlined /> },
] as const

const configPages = [
  { key: 'sources', label: '采集来源', icon: <CloudDownloadOutlined /> },
  { key: 'agents', label: 'Agent 配置', icon: <RobotOutlined /> },
  { key: 'logs', label: '运行日志', icon: <ProfileOutlined /> },
  { key: 'settings', label: '成员与授权', icon: <TeamOutlined /> },
] as const

export type Page = (typeof primaryPages)[number]['key'] | (typeof configPages)[number]['key']

type Props = {
  page: Page
  user: User
  connected: boolean
  onNavigate: (page: Page) => void
  onPassword: () => void
  onLogout: () => void
}

export default function WorkspaceHeader({ page, user, connected, onNavigate, onPassword, onLogout }: Props) {
  const [open, setOpen] = useState<'config' | 'account' | null>(null)
  const config = configPages.filter(item => item.key !== 'settings' || user.role === 'admin')
  const status = connected ? 'API 已连接' : 'API 未连接'

  return <header className="studio-header">
    <button type="button" className="studio-home" aria-label="loom 首页，热点信息大厅" onClick={() => onNavigate('hotspots')}>
      <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
        <path d="M7 18 13 8m-2 14 8-14m-2 14 6-10" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
      </svg>
      loom
    </button>

    <nav className="studio-nav" aria-label="主导航">
      {primaryPages.map(item => <button type="button" key={item.key} aria-label={item.label}
        aria-current={page === item.key ? 'page' : undefined} onClick={() => onNavigate(item.key)}>
        {item.icon}
        <span className="studio-label">{item.label}</span>
        <span className="studio-short">{item.short}</span>
      </button>)}
      <Dropdown trigger={['click']} placement="bottomRight" open={open === 'config'}
        onOpenChange={visible => setOpen(visible ? 'config' : null)}
        menu={{
          selectedKeys: [page],
          items: config.map(item => ({ ...item, onClick: () => onNavigate(item.key) })),
        }}>
        <button type="button" aria-haspopup="menu" aria-expanded={open === 'config'}
          aria-current={config.some(item => item.key === page) ? 'true' : undefined}>
          <SettingOutlined />配置<DownOutlined className="studio-chevron" />
        </button>
      </Dropdown>
    </nav>

    <div className="studio-actions">
      <Dropdown trigger={['click']} placement="bottomRight" open={open === 'account'}
        onOpenChange={visible => setOpen(visible ? 'account' : null)}
        menu={{ items: [
          { key: 'status', label: status, disabled: true },
          { key: 'password', label: '修改密码', icon: <KeyOutlined />, onClick: onPassword },
        ] }}>
        <button type="button" className="studio-account" aria-haspopup="menu" aria-expanded={open === 'account'}
          aria-label={user.username + '，' + status + '，账号菜单'} title={user.username + ' · ' + status}>
          <span className="studio-avatar" data-connected={connected}><UserOutlined /></span>
          <span className="studio-username">{user.username}</span>
          <DownOutlined className="studio-chevron" />
        </button>
      </Dropdown>
      <button type="button" className="studio-logout" onClick={onLogout} aria-label="退出登录" title="退出登录">
        <LogoutOutlined /><span className="studio-logout-label">退出登录</span>
      </button>
    </div>
  </header>
}
