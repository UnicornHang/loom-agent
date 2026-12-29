import { lazy, Suspense, type ReactNode, useEffect, useRef, useState } from 'react'
import { Drawer } from 'antd'
import { ArrowLeftOutlined, ArrowRightOutlined, CaretRightOutlined, CheckOutlined, CloseOutlined, HistoryOutlined, PauseOutlined } from '@ant-design/icons'
import { drawFactory } from './factoryScene'
import './workflow-entry.css'

const EditorialTown = lazy(() => import('./EditorialTown'))

export type MaterialType = 'article' | 'text' | 'video'

export type LineProps = {
  fresh?: boolean
  type: MaterialType
  editorial?: boolean
  busy: boolean
  progress?: { station: number; label: string; skippedProduct: boolean; phase: string; running: boolean }
  name?: string
  onBack?: () => void
  history?: ReactNode
  source?: ReactNode
  issue?: ReactNode
  children: ReactNode
}

export default function ProductionLine(props: LineProps) {
  return props.editorial ? <Suspense fallback={<div role="status">正在加载创作小镇…</div>}><EditorialTown {...props} /></Suspense> : <FactoryLine {...props} />
}

function FactoryLine({ type, busy, progress, name, onBack, history, source, issue, children }: LineProps) {
  const scene = useRef<HTMLCanvasElement>(null)
  const parcel = useRef<HTMLButtonElement>(null)
  const action = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [records, setRecords] = useState(false)
  const [panel, setPanel] = useState<'action' | 'source' | null>(null)
  const [arrived, setArrived] = useState('')
  const active = progress?.station ?? 0
  const phase = progress?.phase ?? 'entry'
  const waiting = !!progress?.running
  const moving = arrived !== phase
  const popup = !moving && !waiting ? panel : null
  const skipProduct = type === 'text' || !!progress?.skippedProduct
  const video = type === 'video'
  const steps = [progress ? '素材确认' : '素材输入', '产品匹配', video ? '剧本与分镜' : 'AI 创作', '成果入库']
  const command = waiting ? '查看进度' : !progress ? '放入素材' : ['核对素材', '选择产品', '打开创作台', '查看成果'][active]
  const title = popup === 'source' ? '参考素材' : !progress ? '放入参考素材' :
    ['确认参考素材', '产品匹配', phase === 'storyboarding' ? '分镜设计' : video ? '剧本创作' : '文章创作', '创作成果'][active]
  const animation = useRef({
    phase: '', position: active === 0 ? -.31 : active === 3 ? 2.7 : 0,
    from: 0, startedAt: 0, time: 0, tilt: 0, dock: 0, landed: false,
  })

  useEffect(() => {
    const canvas = scene.current!
    const ctx = canvas.getContext('2d')
    const motion = animation.current
    if (motion.phase !== phase || !Number.isFinite(motion.startedAt)) {
      motion.phase = phase
      motion.from = Number.isFinite(motion.position) ? motion.position : active
      motion.startedAt = performance.now()
      motion.landed = false
    }
    const distance = Math.abs(active - motion.from)
    const duration = Math.min(2200, 680 + distance * 740)
    let frame = 0
    let last = 0
    let targetTilt = 0
    let width = 0
    let height = 0
    let visible = true
    function paint(dt: number) {
      motion.time += dt
      const t = paused || !ctx || distance < .001 ? 1 : Math.min(1, (performance.now() - motion.startedAt) / duration)
      motion.position = motion.from + (active - motion.from) * t*t*(3-2*t)
      if (t === 1 && !motion.landed) {
        motion.landed = true
        setArrived(phase)
        setPanel(waiting ? null : 'action')
      }
      const compact = window.innerWidth <= 940
      const dock = popup && !compact ? 1 : 0
      motion.dock += (dock - motion.dock) * (paused || compact ? 1 : Math.min(1, dt*7))
      motion.tilt += (targetTilt - motion.tilt) * Math.min(1, dt*4)
      if (!ctx || !width || !height) return
      const point = drawFactory(ctx, width, height, motion.time, motion.position, motion.tilt, video, skipProduct, motion.dock)
      if (parcel.current) {
        parcel.current.style.left = point.x + 'px'
        parcel.current.style.top = point.y + 'px'
        parcel.current.style.width = Math.max(52, point.scale * 92) + 'px'
      }
    }
    function tick(now: number) {
      if (now - last >= 1000/30) {
        paint(last ? Math.min(.1, (now-last)/1000) : 0)
        last = now
      }
      frame = requestAnimationFrame(tick)
    }
    function play() {
      cancelAnimationFrame(frame)
      last = 0
      if (paused || !ctx) paint(0)
      else if (visible && !document.hidden) frame = requestAnimationFrame(tick)
    }
    function point(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      targetTilt = 2*(event.clientX-rect.left)/rect.width-1
    }
    function leave() { targetTilt = 0 }
    const size = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width
      height = entry.contentRect.height
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width*ratio)
      canvas.height = Math.round(height*ratio)
      ctx?.setTransform(ratio,0,0,ratio,0,0)
      paint(0)
    })
    const inView = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; play() })
    inView.observe(canvas)
    size.observe(canvas)
    canvas.addEventListener('pointermove',point)
    canvas.addEventListener('pointerleave',leave)
    document.addEventListener('visibilitychange',play)
    play()
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      inView.disconnect()
      canvas.removeEventListener('pointermove',point)
      canvas.removeEventListener('pointerleave',leave)
      document.removeEventListener('visibilitychange',play)
    }
  }, [paused, phase, active, video, skipProduct, popup, waiting])

  useEffect(() => {
    if (popup && !records) dialog.current?.focus({ preventScroll: true })
  }, [popup, records, phase])

  function open() {
    if (waiting) setRecords(true)
    else setPanel('action')
  }
  function close() {
    setPanel(null)
    action.current?.focus({ preventScroll: true })
  }
  return <section className={'production-line' + (paused ? ' is-paused' : '')} aria-label="创作流水线">
    <header className="factory-toolbar">
      {onBack && <button type="button" aria-label="返回工作流入口" title="返回工作流入口" onClick={onBack}><ArrowLeftOutlined /></button>}
      <div className="line-heading">
        <h1>创作流水线</h1>
        <span title={name}>{name || '新建创作'}</span>
      </div>
      <button type="button" aria-label={paused ? '播放动画' : '暂停动画'} title={paused ? '播放动画' : '暂停动画'} onClick={() => setPaused(v => !v)}>
        {paused ? <CaretRightOutlined /> : <PauseOutlined />}
      </button>
      <button type="button" onClick={() => setRecords(true)}><HistoryOutlined />执行记录{waiting && <i/>}</button>
    </header>
    <div className="line-stage">
      <canvas ref={scene} role="img" aria-label={`包裹${moving ? '正在前往' : '已到达'}${steps[active]}`}/>
      <button type="button" className="line-parcel" ref={parcel} disabled={moving} onClick={open} aria-label={`包裹 · ${command}`}/>
      {popup && <div key={phase + popup} ref={dialog} role="dialog" tabIndex={-1} aria-label={title}
        className="station-window" onKeyDown={e => {
          if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) close()
        }}>
        <header><span>0{popup === 'source' ? 1 : active + 1}</span><h2>{title}</h2>
          {source && active !== 0 && <button type="button" onClick={() => setPanel(popup === 'source' ? 'action' : 'source')}>
            {popup === 'source' ? '返回当前工位' : '参考素材'}</button>}
          <button type="button" aria-label="收起工位" onClick={close}><CloseOutlined /></button>
        </header>
        <div className="station-body">
          {issue}
          {popup === 'source' ? source : children}
        </div>
      </div>}
    </div>
    <div className="line-controls">
      <div className="line-status" role="status"><i/>{busy ? '正在提交' : moving ? '正在送往' + steps[active] : progress?.label ?? '等待放入素材'}</div>
      <div className="factory-stations">
        {steps.map((step, i) => {
          const skipped = skipProduct && i === 1
          const done = i < active || (active === 3 && !moving)
          return <button type="button" key={i} aria-current={i === active ? 'step' : undefined}
            disabled={moving || (i !== active && !(i === 0 && source && !waiting))}
            className={skipped ? 'skipped' : done ? 'done' : ''}
            onClick={() => i === active ? open() : setPanel('source')}>
            <span>{skipped ? '–' : done ? <CheckOutlined /> : '0' + (i + 1)}</span>{skipped ? '跳过选品' : step}
          </button>
        })}
      </div>
      <button className="line-action" type="button" ref={action} disabled={moving} onClick={popup ? close : open}>
        {moving ? '运送中' : popup ? '查看全线' : command} <ArrowRightOutlined />
      </button>
    </div>
    <Drawer title="执行记录" open={records} onClose={() => setRecords(false)} size={420}>
      <div className="line-records">{history || '放入素材并创建任务后，执行记录会显示在这里。'}</div>
    </Drawer>
  </section>
}

