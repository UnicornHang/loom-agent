import type { Page } from './WorkspaceHeader'

const pages: Page[] = ['hotspots', 'entry', 'products', 'contents', 'sources', 'agents', 'logs', 'settings']
const tabs = ['manage', 'models', 'skills', 'retrieval', 'budget', 'mcp']
export const agentKeys = ['analyst', 'recommender', 'writer', 'screenwriter', 'storyboard', 'reviewer', 'collector', 'designer']

export function workspaceRoute(path: string, admin: boolean) {
  const [section, sub, detail] = path.replace(/\/+$/, '').slice(1).split('/')
  const page = section === 'workflows' ? 'entry' : pages.find(key => key === section && (key !== 'settings' || admin)) ?? 'hotspots'
  const tab = page === 'agents' && tabs.includes(sub) ? sub : 'manage'
  const agent = tab === 'manage' && agentKeys.includes(detail) ? detail : agentKeys[0]
  const workflow = section === 'workflows' && sub && /^[a-zA-Z0-9_-]+$/.test(sub) ? sub : null
  let url = '/' + page
  if (page === 'agents') url += tab === 'manage' ? '/manage/' + agent : '/' + tab
  if (workflow) url = '/workflows/' + workflow
  return { page, tab, agent, workflow, url }
}
