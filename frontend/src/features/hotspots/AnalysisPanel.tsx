import { useEffect, useState } from 'react'
import { Alert, App, Button, Spin } from 'antd'
import { ArrowRightOutlined, BulbOutlined } from '@ant-design/icons'
import { api, type HotspotAnalysis, type HotspotDetail, type TopicChoice } from '../../api'
import './analysis.css'

type Props = { item: HotspotDetail; busy: boolean; onSelect: (choice: TopicChoice) => void | Promise<void> }

export default function AnalysisPanel({ item, busy, onSelect }: Props) {
  const { modal, message } = App.useApp()
  const [data, setData] = useState<HotspotAnalysis>()
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [reload, setReload] = useState(0)
  const running = data?.status === 'running'

  useEffect(() => {
    if (!item.body?.trim()) return
    let active = true
    let timer: number | undefined
    async function read() {
      try {
        const result = await api.hotspotAnalysis(item.id)
        if (!active) return
        setData(result)
        if (result.status === 'running') timer = window.setTimeout(read, 3000)
      } catch (e) {
        if (active) setError((e as Error).message)
      }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [item.id, item.body, reload])

  function confirmAnalysis() {
    modal.confirm({
      title: '确认使用这篇文章进行 AI 分析？',
      content: '将标题和正文发送给已配置的热点分析主模型，按模型用量计费。不会发送图片。结果供本团队的创作者查看。请确认有权提交这些内容。',
      okText: '确认有权使用并分析', cancelText: '取消',
      onOk: () => {
        setSending(true)
        setError('')
        api.analyzeHotspot(item.id, item.source_version).then(result => {
          setData(result)
          if (result.status === 'running') setReload(n => n + 1)
        }).catch(e => setError(e.message)).finally(() => setSending(false))
      },
    })
  }

  const report = data?.report
  const stale = data && data.source_version !== item.source_version
  return <section className="reader-scroll analysis-panel" aria-label="热点分析与选题" tabIndex={0}>
    <h2>{item.title}</h2>
    {!item.body?.trim() ? <Alert type="info" showIcon title="这篇内容缺少正文"
      description="仅凭摘要无法分析。可先开始创作，在工作流中补充有权使用的素材。" /> :
      stale ? <Alert type="warning" showIcon title="原文已变化，请关闭并重新打开详情。" /> : <>
        {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={() => {
          setError('')
          setReload(n => n + 1)
        }}>刷新状态</Button>} />}
        {!data && !error && <div className="reader-loading"><Spin /></div>}
        {data && (report ? <>
          <div className="analysis-meta">
            <strong>{report.category}</strong>
            <span>热点分析 v{data.agent_version} · {data.analyzed_at && new Date(data.analyzed_at).toLocaleString('zh-CN')}</span>
          </div>
          <p className="analysis-summary">{report.summary}</p>
          <section className="analysis-hook">
            <h3>核心看点</h3>
            <p>{report.hook}</p>
            <blockquote><span>原文依据</span>{report.evidence}</blockquote>
          </section>
          <dl className="analysis-facts">
            <div><dt>目标读者</dt><dd>{report.audience}</dd></div>
            <div><dt>内容结构</dt><dd>{report.structure}</dd></div>
            <div><dt>种草价值</dt><dd>{report.value}</dd></div>
            <div><dt>风险与核验</dt><dd>{report.risk}</dd></div>
          </dl>
        </> : sending || running ? <div className="analysis-progress" role="status">
          <Spin size="small" />正在分析正文并整理选题，可切回图文阅读。
        </div> : data.blocked_reason ? <Alert type="info" showIcon title="AI 分析尚不可用" description={data.blocked_reason} /> :
          <div className="analysis-start">
            <div><h3>从热点中寻找写作角度</h3><p>提炼看点、读者、结构、种草价值与风险，生成三个不同的选题。</p></div>
            <Button type="primary" disabled={busy} onClick={confirmAnalysis}>开始 AI 分析</Button>
          </div>)}
        {data && !sending && !running && <section className="analysis-topics">
          <h3><BulbOutlined /> {report ? '智能选题' : '本地选题模板'}</h3>
          <p>{report ? '选择一个方向创建工作流，原文与选题将分开保存。' : '以下模板根据标题套用，未调用模型。可直接选择一个方向开始创作。'}</p>
          {data.topics.map((topic, index) => <article className="topic-option" key={index}>
            <strong>{topic.format}</strong>
            <h4>{topic.title}</h4>
            <p>{topic.angle}</p>
            <Button disabled={busy} onClick={async () => {
              try {
                await onSelect({ source_version: data.source_version, analysis_id: data.analysis_id, index })
              } catch (e) {
                message.error((e as Error).message)
              }
            }}>用此选题创作 <ArrowRightOutlined /></Button>
          </article>)}
        </section>}
      </>}
  </section>
}
