import { AutoComplete, Input, Segmented } from 'antd'
import type { WechatBrief } from '../../api'
import './wechat.css'

export const initialBrief: WechatBrief = { mode: 'rewrite', category: '自动判断', angle: '' }
export const categories = ['自动判断', '综合新闻', '社会民生', '家庭争议', '家庭情感', '亲子教育', '国内时政', '国际新闻', '财经商业',
  '科技数码', '教育校园', '职场权益', '健康科普', '生活方式', '文化阅读', '体育赛事', '文艺娱乐', '旅行美食', '汽车出行']

export function WritingBrief({ value, onChange }: { value: WechatBrief; onChange: (next: WechatBrief) => void }) {
  const family = value.category.trim() === '家庭争议'
  return <div className="wx-brief">
    <div className="wx-options">
      <AutoComplete aria-label="文章题材" options={categories.map(value => ({ value }))} value={value.category}
        allowClear placeholder="选择或输入题材" onChange={category => onChange({ ...value, category: category || '' })}>
        <Input maxLength={40} prefix="题材" />
      </AutoComplete>
      <Segmented<WechatBrief['mode']> aria-label="写作方式" value={value.mode} onChange={mode => onChange({ ...value, mode })}
        options={[{value:'rewrite',label:'事实改写'}, {value:'structure',label:'结构仿写'}]} />
    </div>
    <small>{family ? '梳理争点和各方诉求，标明单方说法。请先隐去姓名、学校和住址等身份线索。'
      : value.mode === 'rewrite' ? '从最新进展切入，保留事实和出处，区分报道与评论。' : '借鉴开篇、节奏和转折，用自己的表达重新写。'}</small>
    <Input.TextArea aria-label="写作角度" maxLength={500} autoSize={{minRows:2,maxRows:5}} value={value.angle}
      onChange={e => onChange({ ...value, angle: e.target.value })}
      placeholder={family ? '可选角度，例如孩子谁来接送？从时间成本和分工边界谈起。' : '可选角度，例如从双职工家庭的接送安排讲新政策的影响。'} />
  </div>
}
