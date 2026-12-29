import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Drawer, Modal, Spin, Tooltip } from 'antd'
import {
  ArrowLeftOutlined,
  CaretRightOutlined,
  CheckOutlined,
  ArrowsAltOutlined,
  ShrinkOutlined,
  MessageFilled,
  HistoryOutlined,
  PauseOutlined,
  PlusOutlined,
  MinusOutlined,
  AimOutlined,
} from '@ant-design/icons'
import type { LineProps } from './ProductionLine'
import { createCity, distanceAlongRoute } from './townScene'
import './editorial-town.css'

const stops = [
  { name: '素材驿站', host: '收件员 · 小禾', line: '把新闻或故事交给我吧。选好写作方向，我就把素材送去工坊。' },
  { name: '写作工坊', host: '主笔 · 阿墨', line: '素材收到了！可以调整角度生成初稿，也可以亲自动笔。' },
  { name: '审稿书屋', host: '审稿员 · 小镜', line: '请对照原文核对事实和措辞。需要的话，可以请我做一次 AI 审核。' },
  { name: '稿件邮局', host: '邮局长 · 阿橙', line: '定稿已入库。打开公众号预览，核对封面和摘要后就能存入微信草稿箱。' },
]
const descriptions = [
  '在这里收集参考正文、核对来源，确认素材使用权限。',
  '主笔在这里按选题写稿，也可以手动编辑。模型只在确认后调用。',
  '在这里对照原文，修改段落、上传配图，按需做 AI 审核。',
  '定稿保存在稿件库。这里可以预览、下载或存入公众号草稿箱，不会自动发布。',
]

// Townspeople share the colours and accessories worn by their miniatures.
function Face({ role }: { role: number }) {
  const hat = ['#1baf8e', '#417cc7', '#9158a9', '#e55745', '#ff9827'][role]
  const hair = ['#743c25', '#293c51', '#603548', '#73371f', '#5c3734'][role]
  return (
    <svg className="town-face" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="48" fill="#ffdf88" />
      <circle cx="50" cy="52" r="43" fill="#fff0bd" />
      {role === 0 && (
        <g fill={hair}>
          <circle cx="20" cy="65" r="13" />
          <circle cx="80" cy="65" r="13" />
        </g>
      )}
      <path fill={hat} d="M19 86Q26 69 50 69T81 86Q52 111 19 86Z" />
      <path fill="white" d="M36 74L50 89L64 74Z" />
      <rect x="16" y="17" width="68" height="58" rx="27" fill={hair} />
      <path stroke="#f4a16f" strokeWidth="13" strokeLinecap="round" d="M20 54H80" />
      <rect x="22" y="25" width="56" height="53" rx="24" fill="#ffd1a2" />
      <path fill={hair} d="M20 54Q16 14 53 16Q85 15 81 54Q68 47 62 34Q49 45 34 44L39 38Q28 47 20 54Z" />
      <g fill="#38303b">
        <ellipse cx="38" cy="54" rx="3" ry="4.5" />
        <ellipse cx="62" cy="54" rx="3" ry="4.5" />
      </g>
      <path stroke="#ff937a" strokeWidth="5" strokeLinecap="round" d="M29 61h5M66 61h5" />
      <path d="M44 64Q50 71 56 64" fill="none" stroke="#a04e39" strokeWidth="3" strokeLinecap="round" />
      {role === 2 && (
        <g fill="none" stroke={hair} strokeWidth="2.5">
          <circle cx="37" cy="54" r="10" />
          <circle cx="63" cy="54" r="10" />
          <path d="M47 53H53" />
        </g>
      )}
      <path fill={hat} d="M15 35Q11 3 49 3Q85 3 87 28L78 33Q50 25 15 35Z" />
      <path fill="#172c4240" d="M16 36Q43 18 81 29L79 35Q52 31 16 36Z" />
      <path fill="white" d="M48 8L51 15L58 17L51 19L48 26L45 19L38 17L45 15Z" />
    </svg>
  )
}

export default function EditorialTown({
  progress,
  busy,
  name,
  history,
  issue,
  onBack,
  source,
  children,
  fresh,
}: LineProps) {
  const active = progress?.station ?? 0
  const working = !!progress?.running
  const scene = useRef<HTMLCanvasElement>(null)
  const city = useRef<ReturnType<typeof createCity>>(null)
  const villagers = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLElement>(null)
  const repaint = useRef(() => {})
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [fallback, setFallback] = useState(false)
  const courier = useRef<HTMLButtonElement>(null)
  const [records, setRecords] = useState(false)
  const [preview, setPreview] = useState<number | null>(null)
  const [talking, setTalking] = useState(!!fresh)
  const [zoom, setZoom] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [paused, setPaused] = useState(
    () =>
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      sessionStorage.getItem('loom-town-paused') === '1',
  )
  const [arrived, setArrived] = useState(fresh ? 0 : active)
  const motion = useRef({ position: arrived, time: 0 })
  const moving = !fallback && !paused && active !== arrived
  const role = preview ?? active
  const showing = talking && !moving && preview === null && !working
  const visiting = preview !== null && !moving
  const speaker = stops[preview ?? active]
  const previous = useRef({ active, working })
  const hasSource = !!source && active > 0
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (previous.current.active === active && previous.current.working === working) return
    previous.current = { active, working }
    setPreview(null)
    setTalking(!working)
    setExpanded(false)
  }, [active, working])

  useLayoutEffect(() => {
    city.current?.setZoom(zoom, active)
    repaint.current()
  }, [zoom, active])

  // The modal's portal stays mounted to retain form input. Reset its scroll only
  // after the opening animation and focus restoration for a new stop.
  const lastStation = useRef(active)
  function positionEditor(open: boolean) {
    if (open && showing && lastStation.current !== active && panel.current) {
      panel.current.scrollTop = 0
      lastStation.current = active
    }
  }
  const inDialog = useRef(false)
  useLayoutEffect(() => {
    inDialog.current = showing || visiting || records
  }, [showing, visiting, records])

  useEffect(() => {
    const canvas = scene.current!
    const model = createCity(canvas)
    city.current = model
    if (!model) {
      setFallback(true)
      return
    }
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width && height) {
        model.resize(width, height)
        repaint.current()
      }
    })
    resize.observe(canvas)
    return () => {
      resize.disconnect()
      model.dispose()
      city.current = null
    }
  }, [])

  useEffect(() => {
    const canvas = scene.current!
    if (!city.current) {
      setArrived(active)
      return
    }
    const m = motion.current
    const from = m.position
    const startDistance = distanceAlongRoute(from)
    const distance = Math.abs(distanceAlongRoute(active) - startDistance)
    const duration = paused || distance < 0.001 ? 0 : 165 * distance + 780
    // A fast rewrite may finish while the parcel is still on its return journey.
    if (duration) setArrived(-1)
    const start = performance.now()
    let last = 0,
      frame = 0
    let visible = true
    let landed = false
    function paint(now: number) {
      const elapsed = Math.max(0, now - start)
      const t = duration ? Math.min(1, elapsed / duration) : 1
      const walk = Math.max(0, Math.min(1, (t - 0.11) / 0.74))
      // Accelerate and brake near the doors. Between them the stride is even.
      const ramp = 0.12
      const easeIn = (v: number) => (v * v) / (2 * ramp * (1 - ramp))
      const eased = walk < ramp ? easeIn(walk) : walk > 1 - ramp ? 1 - easeIn(1 - walk) : (walk - ramp / 2) / (1 - ramp)
      m.position = from + (active - from) * eased
      const reach = Math.max(0, 1 - t / 0.11, (t - 0.85) / 0.15)
      const stride = walk === 1 ? 0 : Math.sin(((distanceAlongRoute(m.position) - startDistance) * Math.PI) / 0.71)
      if (!paused && last) m.time += Math.min(0.25, (now - last) / 1000)
      last = now
      const point = city.current?.draw(
        m.time,
        m.position,
        stride,
        reach,
        working && t === 1,
        active < from,
        active,
        t < 1,
      )
      if (point && courier.current) {
        courier.current.style.left = point.worker.x + 'px'
        courier.current.style.top = point.worker.y + 'px'
        courier.current.style.width = Math.max(38, point.size * 1.35) + 'px'
        point.hosts.forEach(({ x, y }, i) => {
          const person = villagers.current?.children[i] as HTMLElement | undefined
          if (!person) return
          person.style.left = x + 'px'
          person.style.top = y + 'px'
          person.style.width = Math.max(30, point.size * 1.13) + 'px'
        })
        point.labels.forEach(({ x, y }, i) => {
          const label = labels.current?.children[i] as HTMLElement | undefined
          if (!label) return
          label.style.left = x + 'px'
          label.style.top = y + 'px'
          label.style.setProperty('--unit', point.size + 'px')
        })
      }
      if (t === 1 && !landed) {
        landed = true
        setArrived(active)
      }
    }
    function tick(now: number) {
      // Leave the GPU idle between ambient frames while writing.
      if (now - last >= 1000 / (inDialog.current && landed ? 6 : 30)) paint(now)
      frame = requestAnimationFrame(tick)
    }
    function sync() {
      cancelAnimationFrame(frame)
      if (!visible || document.hidden) return
      paint(performance.now())
      if (!paused) frame = requestAnimationFrame(tick)
    }
    repaint.current = () => paint(performance.now())
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    intersection.observe(canvas)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      intersection.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [active, paused, working])

  function openStation(i: number) {
    if (working && i === active) {
      setPreview(null)
      setRecords(true)
      return
    }
    setTalking(i === active)
    setPreview(i === active ? null : i)
  }
  function closeDialog() {
    setTalking(false)
    setPreview(null)
    setExpanded(false)
  }
  const action = working ? '查看进度' : [progress ? '核对素材' : '交给小禾', '开始写作', '查看稿件', '查看定稿'][active]
  const line = moving
    ? '包裹已取走，正在送往' + stops[active].name + '…'
    : preview !== null
      ? descriptions[preview]
      : working
        ? progress?.label
        : progress && active === 0
          ? '请核对参考正文，确认使用权限后就能送去写稿。'
          : active === 2 && progress?.label
            ? progress.label
            : stops[active].line
  return (
    <section className={'town' + (paused ? ' town-paused' : '')} aria-label="创作小镇">
      <div
        className={'town-map' + (fallback ? ' no-webgl' : '') + (moving ? ' in-transit' : '')}
        onPointerDown={(e) => {
          if (e.target !== scene.current || !city.current) return
          drag.current = { x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const prev = drag.current
          if (!prev) return
          city.current?.orbit(e.clientX - prev.x, e.clientY - prev.y)
          drag.current = { x: e.clientX, y: e.clientY }
          if (paused) repaint.current()
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <canvas
          ref={scene}
          role="img"
          aria-label={moving ? '送件员正带着包裹前往' + stops[active].name : '稿件包裹位于' + stops[active].name}
        />
        <header>
          {onBack && <Button aria-label="返回写稿入口" icon={<ArrowLeftOutlined />} onClick={onBack} />}
          <h1>创作小镇</h1>
          <span title={name}>{name}</span>
          {!fallback && (
            <Tooltip title="拖动场景旋转，点击复位">
              <Button
                aria-label="复位视角"
                icon={<AimOutlined />}
                onClick={() => {
                  setZoom(0)
                  city.current?.reset()
                  repaint.current()
                }}
              />
            </Tooltip>
          )}
          {!fallback && (
            <Tooltip title={paused ? '播放动画' : '暂停动画'}>
              <Button
                aria-label={paused ? '播放动画' : '暂停动画'}
                icon={paused ? <CaretRightOutlined /> : <PauseOutlined />}
                onClick={() => {
                  sessionStorage.setItem('loom-town-paused', paused ? '0' : '1')
                  setPaused(!paused)
                }}
              />
            </Tooltip>
          )}
          {history && (
            <Button onClick={() => setRecords(true)} icon={<HistoryOutlined />}>
              执行记录
            </Button>
          )}
        </header>
        {!fallback && (
          <div className="town-zoom">
            {[1, -1].map((dir) => (
              <Button
                key={dir}
                aria-label={dir === 1 ? '放大地图' : '缩小地图'}
                icon={dir === 1 ? <PlusOutlined /> : <MinusOutlined />}
                disabled={moving || (dir === 1 ? zoom === 4 : zoom === 0)}
                onClick={() => setZoom((level) => Math.min(4, Math.max(0, level + dir)))}
              />
            ))}
          </div>
        )}
        {fallback && <small>浏览器未启用 WebGL 2，已切换到工位导航。</small>}
        <nav ref={labels} aria-label="小镇工位">
          {stops.map((stop, i) => (
            <button
              key={stop.name}
              type="button"
              disabled={moving}
              aria-label={stop.name}
              aria-current={i === active ? 'step' : undefined}
              onClick={() => openStation(i)}
            >
              <span>
                <b>{i < active && !moving ? <CheckOutlined /> : i + 1}</b>
                {stop.name}
              </span>
            </button>
          ))}
        </nav>
        {!fallback && (
          <div ref={villagers}>
            {stops.map(({ host }, i) => (
              <button
                key={host}
                aria-label={'与' + host + '对话'}
                type="button"
                className="town-courier"
                disabled={moving}
                onClick={() => openStation(i)}
              />
            ))}
          </div>
        )}
        <button
          type="button"
          className="town-courier"
          aria-label="送件员 · 打开当前工位"
          disabled={moving}
          ref={courier}
          onClick={() => openStation(active)}
        />
      </div>
      <div className="town-hint" hidden={showing || visiting}>
        <button type="button" disabled={moving} onClick={() => openStation(active)}>
          <Face role={moving ? 4 : active} />
          <span className="town-speech" role="status">
            <strong>{moving ? '送件员 · 小满' : stops[active].host}</strong>
            <span>
              {working && !moving && <Spin size="small" />}{' '}
              {moving || working
                ? line
                : [
                    progress ? '素材送到啦，一起核对一下吧！' : '今天想写点什么？来驿站找我吧！',
                    '素材已送达，来聊聊写作方向吧！',
                    '稿件在这里，一起过一遍吧！',
                    '定稿已签收，来看看排版吧！',
                  ][active]}
            </span>
          </span>
          {!moving && (
            <span className="town-go">
              <MessageFilled /> {action}
            </span>
          )}
        </button>
      </div>
      <Modal
        open={showing || visiting}
        onCancel={closeDialog}
        centered
        forceRender
        afterOpenChange={positionEditor}
        footer={null}
        width={visiting ? 470 : expanded ? '97vw' : progress ? 1120 : 990}
        rootClassName={'town-window' + (expanded ? ' town-wide' : '')}
        title={
          <div className="town-talk">
            <Face role={role} />
            <div className="town-speech">
              <strong>
                {speaker.host} <em>{speaker.name}</em>
              </strong>
              <span>{busy ? '正在提交，请稍候…' : line}</span>
            </div>
            {showing && (
              <Button
                type="text"
                icon={expanded ? <ShrinkOutlined /> : <ArrowsAltOutlined />}
                aria-label={expanded ? '还原窗口' : '放大窗口'}
                onClick={() => setExpanded((v) => !v)}
              />
            )}
          </div>
        }
      >
        {visiting && (
          <div className="town-visit">
            <Button type="primary" onClick={() => openStation(active)}>
              返回{stops[active].name}
            </Button>
          </div>
        )}
        <div className="town-panel" hidden={!showing} ref={panel} data-station={active}>
          {issue}
          <div className={hasSource ? 'wx-columns' : ''}>
            {hasSource && (
              <aside className="wx-paper wx-reference">
                <h2>参考素材</h2>
                <p>{name}</p>
                {source}
              </aside>
            )}
            {progress ? (
              <div className="wx-paper wx-manuscript">
                {active === 0 && <h2>{name}</h2>}
                {children}
              </div>
            ) : (
              children
            )}
          </div>
        </div>
      </Modal>
      {!showing && !visiting && issue && <div className="town-error">{issue}</div>}
      <Drawer title="执行记录" open={records} onClose={() => setRecords(false)} size={420}>
        <div className="line-records">{history}</div>
      </Drawer>
    </section>
  )
}
