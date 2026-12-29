import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

type Lot = [number, number]
const lots: Lot[] = [
  [-6.8, 8.3],
  [-6.8, 0],
  [0, -6.8],
  [8.3, -6.8],
]
const white = '#fff4da',
  glass = '#4da8b3',
  teal = '#1eaa94',
  dark = '#295974',
  navy = '#325268'
const creamGold = '#ffdf9a'
const amber = '#ff9436',
  yellow = '#ffcd62',
  mint = '#fff2bc'
const colors = ['#f38742', '#4279a7', '#278d83', '#dc5540']
const atDoor = ([x, z]: Lot) => new T.Vector3(x + 1.78, 0, z + 1.78)
const stops = lots.map(atDoor)
const transfer = atDoor([0, 0])
const route = [stops[0], stops[1], transfer, stops[2], stops[3]]
const up = new T.Vector3(0, 1, 0)
const headings = route.slice(1).map((end, i) => Math.atan2(end.x - route[i].x, end.z - route[i].z))
const lanePosition = (station: number) => (station <= 1 ? station : station >= 2 ? station + 1 : station * 2 - 1)
const laneLengths = route.slice(1).map((end, i) => end.distanceTo(route[i]))
export function distanceAlongRoute(station: number) {
  const pos = lanePosition(station)
  return laneLengths.reduce((sum, len, i) => sum + len * T.MathUtils.clamp(pos - i, 0, 1), 0)
}

// Orthographic projection. Architecture and walkable bridges share world coordinates.
export function createCity(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true })
  if (!gl) return null
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-14, 14, 7, -7, 0.1, 180)
  const fixed = new T.Group()
  scene.add(fixed)
  const sun = new T.DirectionalLight(0xfff5dd, 2.2)
  sun.position.set(-9, 17, 9)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 0.1, far: 60 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.0003
  sun.shadow.normalBias = 0.035
  scene.fog = new T.Fog('#bbe8ec', 61, 81)
  const fill = new T.DirectionalLight(0xffdad8, 0.72)
  fill.position.set(8, 4, -8)
  scene.add(sun, fill, new T.HemisphereLight(0xfffafa, 0x95afcb, 1.95))
  const materials = new Map<string, T.Material>()
  function material(color: string, lit = true, alpha = 1) {
    const key = color + lit + alpha
    if (!materials.has(key)) {
      const options = { color, transparent: alpha < 1, opacity: alpha, depthWrite: alpha === 1 }
      materials.set(key, lit ? new T.MeshLambertMaterial(options) : new T.MeshBasicMaterial(options))
    }
    return materials.get(key)!
  }
  const cube = new T.BoxGeometry()
  const sphere = new T.SphereGeometry(1, 12, 9)
  const pillar = new T.CylinderGeometry(1, 1, 1, 24)
  const cone = new T.CylinderGeometry(0.12, 1, 1, 12)
  const round = new RoundedBoxGeometry(1, 1, 1, 1, 0.1)
  function group(parent: T.Object3D, x = 0, y = 0, z = 0) {
    const g = new T.Group()
    g.position.set(x, y, z)
    parent.add(g)
    return g
  }
  function mesh(
    parent: T.Object3D,
    geo: T.BufferGeometry,
    paint: T.Material,
    x: number,
    y: number,
    z: number,
    w = 1,
    h = 1,
    d = 1,
  ) {
    const m = new T.Mesh(geo, paint)
    m.position.set(x, y, z)
    m.scale.set(w, h, d)
    parent.add(m)
    return m
  }
  function box(
    p: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    geo: T.BufferGeometry = cube,
    lit = true,
  ) {
    return mesh(p, geo, material(color, lit), x, y, z, w, h, d)
  }
  function light(p: T.Object3D, x: number, y: number, z: number, w: number, h: number, d: number, color = mint) {
    return box(p, x, y, z, w, h, d, color, cube, false)
  }
  function shadow(p: T.Object3D, x: number, z: number, w: number, d: number, y = 0.015) {
    mesh(p, round, material('#042655', false, 0.36), x, y, z, w, 0.015, d)
  }
  const roofRed = '#d85237',
    roofBlue = '#336a89',
    pine = '#26896e',
    grass = '#98d765',
    wood = '#975c38',
    plank = '#dda361'
  function tree(g: T.Object3D, x: number, z: number, size = 1) {
    const t = group(g, x, 0, z)
    t.scale.setScalar(size)
    box(t, 0, 0.41, 0, 0.105, 0.85, 0.105, wood, pillar)
    if (Math.sin(x * 14 + z * 12) > 0.05) {
      box(t, 0, 0.93, 0, 0.58, 0.93, 0.58, pine, cone)
      box(t, 0, 1.32, 0, 0.48, 0.9, 0.48, '#43b477', cone)
      box(t, 0, 1.65, 0, 0.34, 0.74, 0.34, '#82cb5d', cone)
    } else {
      const pink = Math.sin(x * 99 + z * 3) > 0.62
      box(t, 0, 0.92, 0, 0.57, 0.59, 0.53, pink ? '#ed8493' : '#57ad48', sphere)
      box(t, -0.17, 1.22, 0.1, 0.46, 0.51, 0.47, pink ? '#ffb2ab' : '#8acf49', sphere)
      box(t, 0.25, 1.08, -0.17, 0.36, 0.39, 0.43, pink ? '#ff9890' : '#7cbc41', sphere)
    }
  }
  function platform(g: T.Object3D, width: number, main = false) {
    box(g, 0, -0.17, 0, width, 0.3, width, '#dfb683', round)
    box(g, 0, -0.052, 0, width - 0.18, 0.1, width - 0.18, main ? '#e4bd8d' : '#ffdfaa', round)
    for (const side of [-1, 1]) {
      for (let j = -3; j <= 3; j++) {
        box(g, j * 0.68, -0.035, side * (width / 2 - 0.17), 0.63, 0.08, 0.22, white, round)
        box(g, side * (width / 2 - 0.17), -0.035, j * 0.68, 0.22, 0.08, 0.63, white, round)
      }
    }
  }
  function roof(g: T.Object3D, x: number, y: number, z: number, w: number, d: number, color: string) {
    const pivot = group(g, x, y, z)
    const rise = d * 0.27
    const slant = Math.hypot(d * 0.5, rise)
    // A solid gable beneath two overhanging tiled slopes.
    const gable = new T.Shape()
    gable.moveTo(-d * 0.44, 0)
    gable.lineTo(0, rise)
    gable.lineTo(d * 0.44, 0)
    const geo = new T.ExtrudeGeometry(gable, { depth: w - 0.32, bevelEnabled: false })
    mesh(pivot, geo, material(white), -(w - 0.32) / 2, 0, 0).rotation.y = Math.PI / 2
    for (const side of [-1, 1]) {
      const slope = group(pivot, 0, rise * 0.5, side * d * 0.25)
      slope.rotation.x = side * Math.atan2(rise, d * 0.5)
      box(slope, 0, 0, 0, w, 0.14, slant + 0.1, color, round)
      for (let j = 0; j < 4; j++) box(slope, 0, 0.07, ((j - 1.5) * slant) / 4, w - 0.2, 0.045, 0.05, color)
      for (const a of [-1, 1]) box(slope, a * (w / 2 - 0.03), 0, 0, 0.114, 0.22, slant + 0.1, white)
    }
    box(pivot, 0, rise + 0.04, 0, w + 0.07, 0.16, 0.18, color, round)
    box(pivot, -w * 0.26, rise, -d * 0.18, 0.32, 0.82, 0.36, '#bb6742')
    box(pivot, -w * 0.26, rise + 0.41, -d * 0.18, 0.42, 0.13, 0.46, white)
  }
  function floor(g: T.Object3D, x: number, z: number, w: number, d: number, h: number, color: string, rows = 3) {
    const b = group(g, x, 0, z)
    shadow(b, 0.12, -0.05, w + 0.34, d + 0.3)
    box(b, 0, 0.12, 0, w + 0.14, 0.23, d + 0.14, dark)
    box(b, 0, h / 2 + 0.1, 0, w, h, d, white)
    box(b, 0, h + 0.12, 0, w + 0.08, 0.14, d + 0.08, color)
    box(b, 0, h + 0.235, 0, w + 0.13, 0.105, d + 0.13, white)
    box(b, 0, h + 0.298, 0, w - 0.22, 0.04, d - 0.22, '#a4dbe7')
    for (const side of [0, 1]) {
      const face = group(b)
      face.rotation.y = (side * Math.PI) / 2
      const length = side ? d : w,
        front = (side ? w : d) / 2
      const n = Math.max(2, Math.round(length / 0.52))
      for (let j = 0; j < rows; j++) {
        const y = 0.23 + ((h - 0.25) * (j + 0.54)) / rows
        box(face, 0, y, front + 0.012, length - 0.24, ((h - 0.25) / rows) * 0.66, 0.032, side ? dark : glass)
        for (let i = 1; i < n; i++)
          box(face, (length - 0.24) * (i / n - 0.5), y, front + 0.04, 0.07, ((h - 0.25) / rows) * 0.69, 0.05, white)
        light(
          face,
          0,
          y + ((h - 0.25) / rows) * 0.28,
          front + 0.04,
          length - 0.28,
          0.032,
          0.025,
          side ? '#54c4e5' : '#88f5ed',
        )
      }
    }
    return b
  }
  function door(g: T.Object3D, x: number, z: number, color: string) {
    box(g, x, 0.52, z, 1.04, 1.04, 0.19, white)
    box(g, x, 0.47, z + 0.115, 0.83, 0.92, 0.08, dark)
    box(g, x, 0.45, z + 0.166, 0.06, 0.86, 0.04, teal)
    box(g, x, 1.07, z + 0.12, 1.24, 0.12, 0.5, color)
    box(g, x, 0.055, z + 0.25, 1.24, 0.1, 0.5, '#9aced8')
  }
  function van(g: T.Object3D, x: number, z: number) {
    const v = group(g, x, 0.02, z)
    shadow(v, 0, 0, 0.87, 1.53)
    box(v, 0, 0.23, 0, 0.72, 0.17, 1.45, navy, round)
    box(v, 0, 0.59, -0.28, 0.79, 0.73, 1.01, amber, round)
    box(v, 0, 0.47, 0.5, 0.73, 0.55, 0.55, white, round)
    box(v, 0, 0.55, 0.781, 0.6, 0.22, 0.028, dark)
    for (const sign of [-1, 1]) {
      box(v, 0.367 * sign, 0.55, 0.52, 0.018, 0.22, 0.3, glass)
      light(v, 0.22 * sign, 0.34, 0.79, 0.15, 0.08, 0.015, yellow)
      for (const wheel of [-0.51, 0.46])
        box(v, sign * 0.37, 0.16, wheel, 0.155, 0.12, 0.155, '#193858', pillar).rotation.z = Math.PI / 2
    }
  }
  const pads: T.Group[] = []
  const heights = [3.67, 4.86, 4.59, 3.35]
  lots.forEach(([x, z], i) => {
    const g = group(fixed, x, 0, z)
    platform(g, 5.35)
    const color = colors[i]
    if (i === 0) {
      // Newsstand, magazines and striped canopy.
      floor(g, -0.48, -0.44, 3.18, 2.36, 1.91, color, 1)
      box(g, -0.48, 2.22, -0.44, 3.51, 0.39, 2.62, amber, round)
      box(g, -0.48, 2.44, -0.44, 3.13, 0.06, 2.28, '#ffe2a7')
      for (let j = 0; j < 11; j++) {
        const awning = box(g, -1.98 + j * 0.3, 1.59, 1.03, 0.304, 0.13, 0.84, j % 2 ? white : teal)
        awning.rotation.x = 0.32
        box(g, -1.98 + j * 0.3, 1.39, 1.42, 0.3, 0.17, 0.12, j % 2 ? white : teal, round)
      }
      for (let j = 0; j < 4; j++) {
        box(g, -1.48, 0.13 + 0.145 * j, 1.63, 1.06, 0.133, 0.73, white)
        box(g, -1.48, 0.17 + 0.145 * j, 2.002, 0.94, 0.036, 0.02, glass)
      }
      for (let j = 0; j < 3; j++) box(g, -1.51, 0.642, 1.44 + j * 0.16, 0.8, 0.012, 0.07, dark)
      door(g, 0.31, 0.86, amber)
      roof(g, -0.48, 2.4, -0.44, 3.86, 2.98, roofRed)
    } else if (i === 1) {
      floor(g, -0.56, -0.53, 2.38, 2.44, 3.18, color, 3)
      floor(g, 1.08, -0.91, 0.96, 1.69, 1.84, color, 2)
      door(g, -0.5, 0.76, color)
      roof(g, -0.56, 3.47, -0.53, 2.94, 3.08, roofBlue)
      // An oversized pencil marks the writing studio.
      const pen = group(g, 1.07, 1.65, 0.72)
      pen.rotation.z = -0.32
      box(pen, 0, 0, 0, 0.205, 2.16, 0.205, amber, pillar)
      box(pen, 0, 1.08, 0, 0.21, 0.22, 0.21, white, pillar)
      box(pen, 0, 1.29, 0, 0.2, 0.23, 0.2, '#ff764f', pillar)
      box(pen, 0, -1.3, 0, 0.204, 0.48, 0.204, '#ffdeb0', cone).rotation.x = Math.PI
      box(pen, 0, -1.52, 0, 0.08, 0.17, 0.08, navy, cone).rotation.x = Math.PI
    } else if (i === 2) {
      floor(g, -0.22, -0.61, 2.7, 2.06, 3.1, color, 3)
      floor(g, -1.64, 0.58, 0.86, 1.33, 1.48, color, 2)
      door(g, 0.04, 0.52, color)
      roof(g, -0.22, 3.4, -0.61, 3.16, 2.58, pine)
      const seal = group(g, 0.29, 2.22, 0.62)
      box(seal, 0, 0, 0, 0.81, 0.15, 0.81, white, pillar).rotation.x = Math.PI / 2
      box(seal, 0, 0, 0.09, 0.7, 0.09, 0.7, teal, pillar).rotation.x = Math.PI / 2
      light(seal, -0.22, -0.14, 0.16, 0.18, 0.55, 0.07, white).rotation.z = 0.75
      light(seal, 0.14, 0.02, 0.16, 0.18, 0.91, 0.07, white).rotation.z = -0.69
    } else {
      floor(g, -0.3, -0.78, 3.34, 2, 1.68, color, 1)
      for (const dx of [-0.92, 0.4]) {
        box(g, dx, 0.65, 0.3, 1.17, 1.34, 0.16, white)
        box(g, dx, 0.59, 0.4, 1.04, 1.16, 0.04, dark)
        for (let j = 0; j < 5; j++) box(g, dx, 1.1 - j * 0.1, 0.43, 1.05, 0.07, 0.025, '#92b6d2')
      }
      roof(g, -0.3, 1.99, -0.78, 3.76, 2.69, roofRed)
      box(g, -0.22, 2.15, 0.53, 1.24, 0.73, 0.12, white, round)
      for (const side of [-1, 1])
        box(g, -0.22 + side * 0.27, 2.18, 0.61, 0.72, 0.072, 0.035, roofRed).rotation.z = side * 0.55
      van(g, -0.92, 0.59)
      van(g, 0.39, 0.53)
    }
    tree(g, -2.18, 0.95, 0.59)
    if (i === 0) {
      tree(g, 1.23, -2.04, 0.94)
      tree(g, 0.69, -2.14, 0.68)
    } else if (i !== 1) {
      tree(g, 2, -1.78, 0.88)
      tree(g, 2.04, -0.85, 0.61)
    }
    const pad = group(scene, x, 0, z)
    pads.push(pad)
    for (const side of [0, 1, 2, 3]) {
      const rails = group(pad)
      rails.rotation.y = (side * Math.PI) / 2
      light(rails, 0, 0.036, 2.5, 4.37, 0.042, 0.087, yellow)
    }
  })
  // The town hall clock keeps local time.
  platform(fixed, 5.65, true)
  floor(fixed, -0.41, -0.41, 2.54, 2.54, 2.44, teal, 2)
  floor(fixed, -1.84, 0.03, 0.86, 1.65, 1.63, glass, 2)
  floor(fixed, 1.04, -0.61, 0.73, 1.98, 1.53, glass, 2)
  door(fixed, -0.44, 1.09, roofRed)
  tree(fixed, -2.14, 1.19, 0.65)
  const tower = group(fixed, -0.4, 2.74, -0.4)
  tower.rotation.y = Math.PI / 4
  box(tower, 0, 0.79, 0, 1.6, 1.67, 1.6, white)
  box(tower, 0, 0.12, 0, 1.8, 0.18, 1.8, plank)
  box(tower, 0, 1.62, 0, 1.92, 0.19, 1.92, wood)
  const spire = new T.ConeGeometry(1.55, 1.57, 4)
  mesh(tower, spire, material('#12857e'), 0, 2.46, 0).rotation.y = Math.PI / 4
  box(tower, 0, 3.25, 0, 0.17, 0.17, 0.17, yellow, sphere)
  box(tower, 0, 3.58, 0, 0.035, 0.77, 0.035, wood, pillar)
  const flag = group(scene, -0.4, 6.51, -0.4)
  box(flag, 0.41, 0, 0, 0.8, 0.4, 0.04, roofRed)
  light(flag, 0.38, 0, 0, 0.21, 0.21, 0.06, white).rotation.z = Math.PI / 4
  for (const [r, y, c] of [
    [0.71, 0.818, wood],
    [0.625, 0.865, yellow],
    [0.54, 0.91, white],
  ] as const)
    box(tower, 0, 0.86, y, r, 0.1, r, c, pillar).rotation.x = Math.PI / 2
  for (let i = 0; i < 12; i++) {
    const t = group(tower, 0, 0.86, 0.97)
    t.rotation.z = (i * Math.PI) / 6
    box(t, 0, 0.43, 0, 0.044, 0.086, 0.03, navy)
  }
  const hands = [0.25, 0.4].map((len) => {
    const hub = group(scene, -0.4, 3.6, -0.4)
    hub.rotation.y = Math.PI / 4
    const hand = group(hub, 0, 0, 1)
    box(hand, 0, len / 2, 0, 0.056, len, 0.04, navy)
    return hand
  })
  box(tower, 0, 0.86, 1.04, 0.076, 0.076, 0.076, roofRed, sphere)
  // Raised causeways. The worker travels along the exact center of each lane.
  const signals: T.Group[] = []
  for (let i = 0; i < 4; i++) {
    const a = route[i],
      b = route[i + 1]
    const len = a.distanceTo(b)
    const g = group(fixed, a.x, 0, a.z)
    g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z)
    box(g, 0, -0.36, len / 2, 1.48, 0.41, len, wood)
    box(g, 0, -0.12, len / 2, 1.42, 0.21, len, plank)
    for (const sign of [-1, 1]) light(g, sign * 0.658, 0.027, len / 2, 0.068, 0.029, len, '#f6d094')
    const start = i === 0 || i === 2 ? len / 2 + 1.78 : len / 2 - 1.78
    const arrows = group(scene)
    arrows.position.lerpVectors(a, b, start / len)
    arrows.rotation.y = g.rotation.y
    signals.push(arrows)
    const span = len - 5.38
    light(arrows, 0, 0.05, -0.19, 0.34, 0.055, span - 0.56)
    for (const side of [-1, 1]) {
      const head = light(arrows, side * 0.19, 0.05, span / 2 - 0.42, 0.23, 0.06, 0.78)
      head.rotation.y = -side * 0.68
    }
  }
  // Grass terraces step down into the water. The same shore is visible from every camera angle.
  let seed = 97
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const seaY = -0.94
  const water = mesh(
    scene,
    new T.PlaneGeometry(280, 280),
    new T.ShaderMaterial({
      uniforms: { clock: { value: 0 } },
      vertexShader: `varying vec3 p; void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `varying vec3 p;uniform float clock;
    void main(){
      float d=(p.x+p.z)*.707;
      float u=(p.x-p.z)*.707;
      float edge=.08*sin(2.4*u+clock)+.12*sin(3.2*d+clock);
      float wave=sin(7.5*d+sin(2.*u+clock)+clock)*.5+.5;
      float glint=smoothstep(.91,1.,wave)*smoothstep(.53,.92,sin(3.7*u+d*4.1+sin(d)+clock*.76));
      vec3 color=mix(vec3(.11,.55,.78),vec3(.25,.83,.81),.5+.45*cos(d*.23+u*.09+edge));
      color+=.02*wave+.32*glint;
      gl_FragColor=vec4(mix(color,vec3(.66,.94,.94),smoothstep(13.,33.,-d)),1.);
    }`,
    }),
    0,
    seaY,
    0,
  )
  water.rotation.x = -Math.PI / 2

  function garden(g: T.Object3D, x: number, z: number, n = 6) {
    for (let j = 0; j < n; j++) {
      const dx = x + rand() * 0.95 - 0.47,
        dz = z + rand() * 0.56 - 0.28
      box(g, dx, 0.13, dz, 0.22, 0.2, 0.22, j % 2 ? '#68ae48' : '#4b9e53', sphere)
      box(g, dx, 0.31, dz, 0.084, 0.088, 0.084, [white, '#fd7390', yellow][j % 3], sphere)
    }
  }
  function cottage(g: T.Object3D, c: string) {
    box(g, 0, 0.7, 0, 1.81, 1.4, 1.65, white)
    roof(g, 0, 1.4, 0, 2.22, 2.02, c)
    box(g, -0.33, 0.46, 0.83, 0.56, 0.91, 0.06, wood, round)
    for (const side of [0, 1]) {
      const face = group(g)
      face.rotation.y = (side * Math.PI) / 2
      const x = side ? 0 : 0.46
      box(face, x, 0.83, 0.85 + side * 0.08, 0.51, 0.61, 0.09, dark)
      box(face, x, 0.83, 0.912 + side * 0.08, 0.06, 0.61, 0.03, white)
      box(face, x, 0.83, 0.912 + side * 0.08, 0.51, 0.06, 0.03, white)
      box(face, x, 0.49, 0.933 + side * 0.08, 0.64, 0.1, 0.21, c)
    }
  }
  // Build the waterfront in terraces around the four addresses.
  for (let i = -10; i <= 8; i++)
    for (let j = -10; j <= 8; j++) {
      const x = i * 2,
        z = j * 2,
        depth = x + z
      const edge = depth <= 4 && depth >= -20 && Math.abs(x - z) < 25
      const pier = (Math.abs(x + 7) < 4 && z >= 4 && z <= 10) || (Math.abs(z + 7) < 4 && x >= 4 && x <= 10)
      const park = depth <= 8 && Math.abs(x - z) < 6
      if (!edge && !pier && !park) continue
      const h = depth < -13 ? 0.83 : depth < -10 ? 0.35 : -0.08
      const patch = group(fixed, x, h, z)
      box(patch, 0, -0.85, 0, 2.01, 1.39, 2.01, '#b97850', round)
      box(patch, 0, -0.165, 0, 2.02, 0.31, 2.02, grass, round)
      if (depth >= 4 || pier) {
        box(patch, 0, -0.833, 0, 2.56, 0.33, 2.56, '#ffdf9d', round)
        box(patch, 0, -0.982, 0, 2.93, 0.14, 2.93, '#a7efe0', round)
      }
      const reserved = lots.concat([[0, 0]]).some(([a, b]) => Math.abs(x - a) < 3.36 && Math.abs(z - b) < 3.36)
      if (reserved || (x === 4 && z === 4)) continue
      if (depth <= -10 && Math.abs(x - z) < 22 && i % 2 === 0 && j % 2 === 0 && Math.abs(x - z) >= 4) {
        cottage(patch, [roofRed, roofBlue, '#c9812d', pine][Math.floor(rand() * 4)])
        garden(patch, -0.46, 1.24)
      } else if (depth < -9 || (depth < -5 && Math.abs(x - z) < 4) || Math.abs(x - z) >= 20) {
        tree(patch, rand() - 0.5, rand() - 0.5, 0.72 + rand() * 1.24)
        if (rand() > 0.5) tree(patch, 0.67, -0.73, 0.72)
      } else if (depth >= 6 && !pier) {
        tree(patch, 0, 0, 0.71 + rand() * 0.46)
        garden(patch, 0.35, 0.61)
      } else if (Math.abs(x - 2) > 1 && Math.abs(z - 2) > 1) garden(patch, 0, 0.02)
    }
  function lamp(g: T.Object3D, x: number, z: number) {
    box(g, x, 0.72, z, 0.048, 1.5, 0.048, navy, pillar)
    box(g, x, 0.14, z, 0.13, 0.28, 0.13, navy, pillar)
    box(g, x, 1.54, z, 0.172, 0.36, 0.172, '#ffefa0', pillar, false)
    box(g, x, 1.83, z, 0.25, 0.24, 0.25, navy, cone)
  }
  for (const [x, z] of lots) {
    lamp(fixed, x - 1.95, z + 2.37)
    garden(fixed, x - 1.16, z + 2.21, 5)
  }
  // Timber fencing along the edge of the promenade.
  function fence(x: number, z: number, length: number, angle: number) {
    const rail = group(fixed, x, -0.09, z)
    rail.rotation.y = angle
    for (let k = 0; k <= length; k++) {
      box(rail, k, 0.32, 0, 0.14, 0.69, 0.14, white, round)
      box(rail, k, 0.67, 0, 0.18, 0.09, 0.18, plank)
    }
    for (const y of [0.24, 0.51]) box(rail, length * 0.5, y, 0, length, 0.082, 0.084, white)
  }
  fence(-9.65, 4.2, 6, -Math.PI / 2)
  fence(4.2, -9.65, 6, 0)
  // A fountain and a post box face the promenade.
  const fountain = group(fixed, 4, -0.09, 4)
  box(fountain, 0, 0.12, 0, 0.98, 0.24, 0.98, white, pillar)
  box(fountain, 0, 0.245, 0, 0.846, 0.06, 0.846, '#57d8db', pillar)
  box(fountain, 0, 0.58, 0, 0.119, 0.65, 0.119, plank, pillar)
  box(fountain, 0, 0.89, 0, 0.46, 0.15, 0.46, white, pillar)
  box(fountain, 0, 1, 0, 0.38, 0.08, 0.38, '#8ceffa', pillar)
  for (let i = 0; i < 8; i++) {
    const stream = group(fountain)
    stream.rotation.y = (i * Math.PI) / 4
    box(stream, 0.434, 0.637, 0, 0.058, 0.414, 0.056, '#94e8ee', sphere).rotation.z = 0.29
  }
  const spray = new T.InstancedMesh(sphere, material('#c2ffff', false), 20)
  scene.add(spray)
  const droplet = new T.Matrix4()
  const mailbox = group(fixed, 10.39, 0, -7.05)
  box(mailbox, 0, 0.37, 0, 0.09, 0.74, 0.09, navy, pillar)
  box(mailbox, 0, 0.95, 0, 0.66, 0.69, 0.56, roofRed, round)
  box(mailbox, 0, 1.11, 0.29, 0.48, 0.08, 0.03, navy)
  box(mailbox, 0, 0.89, 0.29, 0.23, 0.11, 0.03, white)
  // The old windmill above the village.
  const mill = group(fixed, -7, 0.78, -7)
  mill.rotation.y = Math.PI / 4
  mesh(mill, new T.CylinderGeometry(0.84, 1.28, 3.38, 16), material(white), 0, 1.69, 0)
  box(mill, 0, 3.91, 0, 1.36, 1.52, 1.36, roofRed, cone)
  box(mill, 0, 1.47, 0, 1.19, 0.16, 1.19, wood, pillar)
  const wheel = group(scene, -7 + 0.99, 3.93, -7 + 0.99)
  wheel.rotation.y = Math.PI / 4
  const rotor = group(wheel)
  for (let j = 0; j < 4; j++) {
    const vane = group(rotor)
    vane.rotation.z = (j * Math.PI) / 2
    box(vane, 0, 1.18, 0, 0.085, 2.37, 0.108, wood)
    box(vane, 0.24, 1.44, 0, 0.4, 1.74, 0.06, white)
    for (let k = 0; k < 5; k++) box(vane, 0.24, 0.62 + 0.42 * k, 0.04, 0.44, 0.054, 0.052, plank)
  }
  box(rotor, 0, 0, 0.12, 0.2, 0.2, 0.2, yellow, sphere)
  // Docks and small sailing boats
  for (const dir of [0, 1]) {
    const dock = group(fixed, dir ? 9 : -5, -0.18, dir ? -5 : 9)
    dock.rotation.y = dir ? Math.PI / 2 : 0
    for (let k = 0; k < 13; k++) box(dock, 0, 0.01, k * 0.32, 1.38, 0.14, 0.3, k % 2 ? plank : '#db9153')
    for (const side of [-1, 1])
      for (let k = 0; k < 3; k++) {
        box(dock, 0.64 * side, -0.32, 1.75 + k, 0.095, 1.36, 0.095, wood, pillar)
        box(dock, 0.64 * side, 0.22, 1.75 + k, 0.108, 0.084, 0.108, white, pillar)
      }
  }
  const vessels = [
    [1, 10],
    [11.5, 1.2],
    [-3.3, 13.5],
    [13.3, -3.1],
  ].map(([x, z], i) => {
    const boat = group(scene, x, seaY, z)
    const paint = i % 2 ? roofRed : roofBlue
    box(boat, 0, 0.04, 0, 0.56, 0.27, 1.22, paint, sphere)
    box(boat, 0, 0.22, 0, 0.54, 0.11, 1.13, white, sphere)
    box(boat, 0, 1.1, 0, 0.034, 1.92, 0.034, wood, pillar)
    const sail = new T.Shape()
    sail.moveTo(0, 0)
    sail.lineTo(1, 0)
    sail.lineTo(0, 1.62)
    const sheet = new T.ExtrudeGeometry(sail, { depth: 0.042, bevelEnabled: false })
    mesh(boat, sheet, material(white), 0, 0.44, 0).rotation.y = -Math.PI / 2
    mesh(boat, sheet, material(i % 2 ? yellow : roofRed), 0, 0.44, -0.06, 0.68, 0.85, 1).rotation.y = Math.PI / 2
    box(boat, 0, 2, 0, 0.04, 0.18, 0.41, paint)
    return boat
  })
  const birds = Array.from({ length: 6 }, () => {
    const bird = group(scene)
    const wings = [-1, 1].map((side) => {
      const arm = group(bird)
      box(arm, side * 0.21, 0, 0, 0.46, 0.061, 0.15, white, round)
      box(arm, side * 0.5, -0.04, 0, 0.19, 0.051, 0.08, navy).rotation.z = -side * 0.41
      return arm
    })
    box(bird, 0, 0, 0.07, 0.094, 0.097, 0.29, white, sphere)
    box(bird, 0, 0, 0.36, 0.052, 0.05, 0.12, yellow, sphere)
    return { bird, wings }
  })
  const hosts = lots.map(([x, z], i) => {
    const host = group(fixed, x + [0.24, -1.2, 0.15, 0.37][i], 0, z + [1.92, 1.31, 1.3, 2.36][i])
    host.rotation.y = Math.PI / 4
    const hat = ['#1baf8e', '#417cc7', '#9158a9', '#e55745'][i]
    const skin = '#ffd1a2'
    for (const side of [-1, 1]) {
      box(host, side * 0.106, 0.18, 0, 0.163, 0.36, 0.19, navy, round)
      box(host, side * 0.106, 0.07, 0.045, 0.18, 0.14, 0.28, wood, round)
    }
    box(host, 0, 0.56, 0, 0.49, 0.52, 0.37, hat, round)
    box(host, 0, 0.68, 0.19, 0.13, 0.13, 0.016, white).rotation.z = 0.78
    box(host, 0, 1, 0, 0.32, 0.32, 0.3, skin, sphere)
    box(host, 0, 1.08, -0.08, 0.34, 0.32, 0.292, wood, sphere)
    box(host, 0, 1.26, 0, 0.38, 0.2, 0.37, hat, sphere)
    box(host, 0, 1.23, 0.26, 0.09, 0.09, 0.08, yellow, sphere)
    for (const side of [-1, 1]) {
      box(host, side * 0.12, 1.025, 0.28, 0.031, 0.054, 0.032, navy, sphere)
      if (i === 2) mesh(host, new T.TorusGeometry(0.102, 0.013, 5, 15), material(navy), side * 0.12, 1.02, 0.29)
      if (i === 0) box(host, side * 0.295, 0.885, -0.072, 0.14, 0.156, 0.16, wood, sphere)
    }
    box(host, -0.29, 0.57, 0, 0.143, 0.33, 0.17, hat, round)
    box(host, -0.29, 0.39, 0, 0.081, 0.09, 0.094, skin, sphere)
    const joint = group(scene, host.position.x + 0.2, 0.71, host.position.z - 0.2)
    joint.rotation.y = host.rotation.y
    const arm = group(joint)
    box(arm, 0, -0.13, 0, 0.154, 0.31, 0.18, hat, round)
    box(arm, 0, -0.31, 0, 0.092, 0.11, 0.095, skin, sphere)
    return { host, arm }
  })

  // Batch repeated static pieces by geometry and material.
  const batches = new Map<string, T.Mesh[]>()
  fixed.updateMatrixWorld(true)
  fixed.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return
    const key = obj.geometry.uuid + obj.material.uuid
    if (!batches.has(key)) batches.set(key, [])
    batches.get(key)!.push(obj)
  })
  scene.remove(fixed)
  for (const parts of batches.values()) {
    const inst = new T.InstancedMesh(parts[0].geometry, parts[0].material, parts.length)
    parts.forEach((part, i) => inst.setMatrixAt(i, part.matrixWorld))
    inst.castShadow = !(inst.material as T.Material).transparent
    inst.receiveShadow = true
    scene.add(inst)
  }

  const worker = group(scene)
  worker.scale.setScalar(1.12)
  const legs = [-1, 1].map((sign) => {
    const hip = group(worker, sign * 0.12, 0.47, 0)
    box(hip, 0, -0.17, 0, 0.185, 0.41, 0.21, navy, round)
    box(hip, 0, -0.39, 0.046, 0.2, 0.14, 0.32, '#08294f', round)
    return hip
  })
  const body = group(worker)
  box(body, 0, 0.73, 0, 0.52, 0.59, 0.38, amber, round)
  box(body, 0, 0.69, -0.23, 0.47, 0.49, 0.24, '#bb551b', round)
  box(body, 0, 0.74, -0.37, 0.33, 0.07, 0.04, creamGold)
  box(body, 0, 1.24, 0, 0.273, 0.293, 0.262, '#ffd29b', sphere)
  box(body, 0, 1.32, -0.06, 0.29, 0.23, 0.246, '#583d38', sphere)
  for (const side of [-1, 1]) {
    box(body, 0.102 * side, 1.24, 0.243, 0.022, 0.038, 0.024, navy, sphere)
    box(body, 0.27 * side, 0.82, 0.18, 0.146, 0.2, 0.49, amber, round)
  }
  box(body, 0, 1.46, 0, 0.315, 0.161, 0.315, amber, sphere)
  box(body, 0, 1.42, 0.22, 0.5, 0.064, 0.37, yellow, round)
  light(body, 0, 1.51, 0.294, 0.14, 0.084, 0.02, white)
  const parcel = group(body, 0, 0.86, 0.46)
  box(parcel, 0, 0, 0, 0.53, 0.47, 0.43, '#ffb050', round)
  box(parcel, 0, 0, 0, 0.095, 0.482, 0.447, '#f0602b')
  box(parcel, 0.145, 0, 0.222, 0.136, 0.11, 0.012, white)
  for (const sign of [-1, 1]) box(parcel, sign * 0.28, -0.1, 0, 0.082, 0.092, 0.09, '#ffd29b', sphere)
  const ground = group(scene)
  shadow(ground, 0, 0, 0.72, 0.63, 0.086)
  const marker = mesh(ground, new T.TorusGeometry(0.54, 0.036, 6, 40), material('#ffdc68', false), 0, 0.09, 0)
  marker.rotation.x = Math.PI / 2
  const pointer = box(ground, 0, 2, 0, 0.16, 0.27, 0.16, yellow, cone, false)
  pointer.rotation.x = Math.PI

  let magnification = 1,
    focus = 0
  function setZoom(level: number, station: number) {
    magnification = 1 + level * 0.35
    focus = station
  }
  let w = 1,
    h = 1,
    azimuth = Math.PI / 4,
    tilt = 0.49
  function resize(width: number, height: number) {
    w = width
    h = height
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.setSize(w, h, false)
  }
  function screen(v: T.Vector3) {
    const p = v.clone().project(camera)
    return { x: ((p.x + 1) * w) / 2, y: ((1 - p.y) * h) / 2 }
  }
  function draw(
    time: number,
    position: number,
    stride: number,
    reach: number,
    working: boolean,
    returning: boolean,
    active: number,
    travel: boolean,
  ) {
    const portrait = h > w * 1.2
    const pitch = portrait ? tilt + 0.41 : tilt + 0.08
    const angle = portrait ? Math.max(0.12, azimuth - 0.53) : azimuth
    const pos = lanePosition(position)
    const lane = T.MathUtils.clamp(returning ? Math.ceil(pos) - 1 : Math.floor(pos), 0, 3)
    const a = route[lane],
      b = route[lane + 1]
    worker.position.lerpVectors(a, b, pos - lane)
    ground.position.copy(worker.position)
    // Turn the courier through the corner over the last and first few steps.
    const corner = Math.round(pos)
    const turn = T.MathUtils.smoothstep(pos, corner - 0.13, corner + 0.13)
    const heading =
      corner > 0 && corner < headings.length
        ? T.MathUtils.lerp(headings[corner - 1], headings[corner], turn)
        : headings[lane]
    const facing = heading + (returning ? Math.PI : 0)
    worker.rotation.y = facing + Math.atan2(Math.sin(angle - facing), Math.cos(angle - facing)) * reach
    legs[0].rotation.x = stride * 0.63
    legs[1].rotation.x = -stride * 0.63
    body.position.y = Math.abs(stride) * 0.045 + Math.sin(time * 3) * 0.012
    parcel.position.z = 0.44 + 0.13 * reach
    pointer.position.y = 2.22 + 0.08 * Math.sin(time * 4)
    for (let i = 0; i < spray.count; i++) {
      const age = (time * 1.09 + i * 0.23) % 1
      const r = age * 0.31
      droplet.makeScale(0.036, 0.067, 0.036)
      droplet.setPosition(4 + r * Math.sin(i * 3), 0.95 + 2.75 * age * (1 - age), 4 + r * Math.cos(i * 3))
      spray.setMatrixAt(i, droplet)
    }
    spray.instanceMatrix.needsUpdate = true
    rotor.rotation.z = time * 0.43
    ;(water.material as T.ShaderMaterial).uniforms.clock.value = time
    vessels.forEach((boat, i) => {
      boat.position.y = seaY + 0.044 * Math.sin(2.3 * time + 2 * i)
      boat.rotation.set(0.046 * Math.sin(time * 1.76 + i), i % 2 ? 0.19 : 1.38, 0.09 * Math.sin(time * 1.43 + i))
      if (i === 0) boat.position.x = 0.2 + 2.31 * Math.sin(time * 0.19)
      if (i === 1) boat.position.z = 0.2 + 2.31 * Math.cos(time * 0.19)
    })
    birds.forEach(({ bird, wings }, i) => {
      const t = time * 0.21 + i * 0.28 + (i > 2 ? 2.7 : 0)
      const r = 12 + (i % 3)
      bird.position.set(Math.cos(t) * r, 3 + 0.51 * Math.sin(t * 4) + i * 0.25, Math.sin(t) * r)
      bird.rotation.y = -t
      wings[0].rotation.z = -0.2 - Math.sin(time * 5 + i) * 0.42
      wings[1].rotation.z = -wings[0].rotation.z
    })
    hosts.forEach(({ arm }, i) => {
      arm.rotation.z = i === active ? 2.38 + Math.sin(5 * time) * 0.41 : 0.19 + Math.sin(time * 2 + i) * 0.09
    })
    const now = new Date()
    const minutes = now.getMinutes() + now.getSeconds() / 60
    hands[0].rotation.z = (-(now.getHours() + minutes / 60) * Math.PI) / 6
    hands[1].rotation.z = (-minutes * Math.PI) / 30
    flag.rotation.y = 0.65 + 0.31 * Math.sin(time * 2.5)
    marker.scale.setScalar(1 + Math.sin(time * (working ? 7 : 3)) * 0.09)
    pads.forEach((p, i) => {
      p.visible = i === active
    })
    signals.forEach((g, i) => {
      g.scale.z = travel && returning && i >= lanePosition(active) && i <= 2 ? -1 : 1
      const highlighted = travel ? lane === i : i === [0, 1, 3, -1][active]
      for (const m of g.children) (m as T.Mesh).material = material(highlighted ? '#ff761c' : mint, false)
    })
    const mobile = w < 680
    const target = new T.Vector3(0, 1.36, 0)
    // Fit the projected platform corners and sign anchors, including after a drag.
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    const depth = (x: number, y: number, z: number) =>
      Math.sin(pitch) * (sin * x + cos * z) - Math.cos(pitch) * (y - target.y)
    const centers = lots.map(([x, z]) => cos * x - sin * z)
    const half = (sin + cos) * 2.8
    const left = Math.min(...centers) - half,
      right = Math.max(...centers) + half
    const upper = Math.min(...lots.map(([x, z], i) => depth(x, heights[i] + 0.26, z)), depth(-0.4, 6.8, -0.4))
    const lower = Math.max(...lots.map(([x, z]) => depth(x + 2.8, -0.75, z + 2.8)))
    const margin = h < 420 ? 75 : mobile ? 100 : 123
    const bottom = h < 500 ? 65 : 108
    let unit = Math.min((w - 18) / (right - left), (h - margin - bottom) / (lower - upper))
    if (unit <= 0) return
    let top = (h + margin - bottom - (upper + lower) * unit) / 2
    let center = (left + right) / 2
    if (!travel && magnification > 1) {
      const [x, z] = lots[focus]
      const blend = 1 - 1 / magnification
      center = T.MathUtils.lerp(center, cos * x - sin * z, Math.min(1, blend * 1.85))
      top =
        (h + margin - bottom) / 2 -
        T.MathUtils.lerp((upper + lower) / 2, depth(x, 1, z), Math.min(1, blend * 1.85)) * unit * magnification
      unit *= magnification
    }
    if (travel && mobile) {
      target.lerp(worker.position, 0.92)
      unit *= Math.min(2.4, h / 215)
      top = h / 2 + 25
      center = 0
    }
    camera.left = center - w / (2 * unit)
    camera.right = center + w / (2 * unit)
    camera.top = top / unit
    camera.bottom = (top - h) / unit
    camera.position
      .copy(target)
      .add(
        new T.Vector3(
          Math.sin(angle) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(angle) * Math.cos(pitch),
        ).multiplyScalar(60),
      )
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    renderer.render(scene, camera)
    return {
      worker: screen(worker.position.clone().addScaledVector(up, 0.95)),
      hosts: hosts.map(({ host }) => screen(host.position.clone().addScaledVector(up, 0.78))),
      labels: lots.map(([x, z], i) => screen(new T.Vector3(x, heights[i] + 0.26, z))),
      size: unit,
    }
  }
  function orbit(dx: number, dy: number) {
    azimuth = T.MathUtils.clamp(azimuth + dx * 0.003, Math.PI / 4 - 0.31, Math.PI / 4 + 0.31)
    tilt = T.MathUtils.clamp(tilt + dy * 0.002, 0.32, 0.74)
  }
  function reset() {
    azimuth = Math.PI / 4
    tilt = 0.49
    magnification = 1
  }
  function dispose() {
    const geometries = new Set<T.BufferGeometry>()
    scene.traverse((o) => {
      if (o instanceof T.Mesh) geometries.add(o.geometry)
      if (o instanceof T.InstancedMesh) o.dispose()
    })
    water.material.dispose()
    geometries.forEach((g) => g.dispose())
    materials.forEach((m) => m.dispose())
    sun.shadow.dispose()
    renderer.dispose()
  }
  return { resize, draw, orbit, reset, dispose, setZoom }
}
