// Parallel projection in local coordinates: X along the conveyor, Y across, Z up.
type Point = [number, number]
type Paint = string | CanvasGradient
type Finish = [string, string, string, string]
const steel: Finish = ['#89a7c5','#4c6c90','#273d5e','#182946']
const pearl: Finish = ['#ffffff','#c4d9f1','#8fa8cd','#506790']
const night: Finish = ['#42597b','#243957','#152842','#0a172e']
const blue: Finish = ['#94c5ff','#527fec','#3353c1','#142e88']
const gold: Finish = ['#ffdc86','#ffae3e','#eb741f','#aa471b']
const ink = '#08172e'
const cyan = '#51edff'
const mint = '#58ffcc'
const violet = '#ac93ff'
const stations = [-405,-135,135,405]

// The parcel and belt use the same distance, measured in station intervals.
// Pan towards the parcel when a station dialog occupies the right side.
export function drawFactory(c: CanvasRenderingContext2D, width: number, height: number,
  time: number, position: number, tilt: number, video: boolean, skipProduct: boolean, dock: number) {
  c.clearRect(0, 0, width, height)
  c.save()
  const cargo = stations[0] + position * 270
  const active = Math.max(0, Math.round(position))
  const wide = Math.min(width / 1160, height / 358)
  const zoom = Math.min(width * .5 / 380, height / 323)
  const scale = wide + (zoom - wide) * dock
  const center = width / 2 - dock * (width * .245 + cargo * scale)
  const baseline = height / 2 + (76 - dock * cargo * .083) * scale
  c.translate(center, baseline)
  c.scale(scale, scale)
  c.lineJoin = 'round'
  const dx = -.53 + tilt * .08
  const dy = .083 - tilt * .024
  const p = (x: number, y: number, z = 0): Point => [x + dx * y, y * .51 + x * dy - z]
  function path(points: Point[], fill: Paint | null, stroke?: Paint, weight = 1) {
    c.beginPath()
    for (const [i, pt] of points.entries()) i ? c.lineTo(...pt) : c.moveTo(...pt)
    if (fill) { c.closePath(); c.fillStyle = fill; c.fill() }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = weight; c.stroke() }
  }
  function line(a: Point, b: Point, stroke: Paint, weight = 1) { path([a, b], null, stroke, weight) }
  function gradient(a: Point, b: Point, ...colors: string[]) {
    const g = c.createLinearGradient(...a, ...b)
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v))
    return g
  }
  function oval([x,y]: Point, rx: number, ry: number, fill: Paint, edge?: string) {
    c.beginPath(); c.ellipse(x,y,rx,ry,0,0,Math.PI*2); c.fillStyle = fill; c.fill()
    if (edge) { c.strokeStyle = edge; c.lineWidth = 1; c.stroke() }
  }
  function glow([x,y]: Point, rx: number, ry: number, color: string) {
    c.save(); c.translate(x,y); c.scale(rx,ry)
    const g = c.createRadialGradient(0,0,0,0,0,1)
    g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00')
    c.fillStyle = g; c.fillRect(-1,-1,2,2); c.restore()
  }
  function box(x: number, y: number, z: number, w: number, d: number, h: number, mat: Finish, bevel = 0) {
    const l=x-w/2, r=x+w/2, f=y+d/2, b=y-d/2, t=z+h
    const cut = Math.min(w/3,d/3,bevel)
    const ring: Point[] = [[l+cut,b],[r-cut,b],[r,b+cut],[r,f-cut],[r-cut,f],[l+cut,f],[l,f-cut],[l,b+cut]]
    const top = ring.map(([a,b]) => p(a,b,t))
    const low = ring.map(([a,b]) => p(a,b,z))
    for (let i=2; i<= (cut ? 5 : 4); i++) {
      if (i === 3 && !cut) continue
      const tone = i===4 ? gradient(top[i],low[i],mat[2],mat[3]) : i===3 ? mat[2] : mat[3]
      path([top[i],top[i+1],low[i+1],low[i]], tone, '#04102745',.75)
    }
    path(top,gradient(top[0],top[4],mat[0],mat[1]),'#e5faff55',.8)
    if (h>5) line(top[4], top[5], '#ffffff77', 1.2)
  }
  function led(x:number,y:number,z:number,w:number,color:string,weight=2) {
    const a=p(x-w/2,y,z), b=p(x+w/2,y,z)
    line(a,b,color+'36',weight+5); line(a,b,color,weight)
  }
  function label(x:number,y:number,z:number,value:string,size:number,color:string) {
    c.save(); c.translate(...p(x,y,z)); c.transform(1,dy,0,1,0,0)
    c.fillStyle=color; c.font='bold '+size+'px Consolas, monospace'
    c.textAlign='center'; c.textBaseline='middle'; c.fillText(value,0,0); c.restore()
  }
  function cylinder(x:number,y:number,z:number,r:number,h:number,mat:Finish) {
    const [a,b]=p(x,y,z)
    oval([a,b],r,r*.39,mat[3])
    c.fillStyle=gradient([a-r,b],[a+r,b],mat[2],mat[1],mat[2],mat[3])
    c.fillRect(a-r,b-h,2*r,h)
    oval([a,b-h],r,r*.39,mat[1],'#eaf7ff88')
  }
  function vents(x:number,y:number,z:number,count:number) {
    for(let i=0;i<count;i++) line(p(x+5*i,y,z),p(x+5*i+2,y,z+6),ink,2.5)
  }

  // Etched grid and illuminated floor traces.
  const span = 42 * Math.ceil((width / scale + height / scale + 500) / 42)
  for (let i=-span; i<=span; i+=42) {
    line(p(-span,i),p(span,i),'#7eaff61b')
    line(p(i,-span),p(i,span),'#7eaff61b')
  }
  for (let x=-672;x<=672;x+=84) for(let y=-504;y<252;y+=84) {
    line(p(x-2,y),p(x+2,y),'#8fcfff52')
    line(p(x,y-3),p(x,y+3),'#8fcfff52')
  }
  for (const side of [-1,1]) {
    const trace = (x:number,y:number) => p(side*x,y)
    for (let i=0;i<3;i++) {
      const x=350+i*21
      const points = [trace(x,-40),trace(x,-155+i*12),trace(x+80,-235+i*12),trace(720,-235+i*12)]
      path(points,null,'#57adff38',1.4)
      oval(points[2],3,1.6,'#71c9ff99')
    }
  }
  const beat=(Math.sin(time*3)+1)/2
  const period=time/5
  glow(p(stations[active],0,80),210,160,'#388dff33')
  glow(p(0,20),655,82,'#02091bfa')
  // Individual machine foundations, feet and recessed front instrumentation.
  stations.forEach((x,i)=>{
    const accent = [cyan,skipProduct ? '#8596ab' : '#ffbf5e',violet,mint][i]
    glow(p(x,0),178,75,'#030d22ee')
    if (active===i) glow(p(x,40),150,64,accent+'66')
    box(x,0,0,190,155,11,night,13)
    box(x,0,11,185,151,4,steel,12)
    box(x,0,15,179,146,7,night,12)
    box(x,0,22,173,140,4,steel,10)
    box(x,0,26,167,137,3,night,10)
    led(x,76,9,92,accent,active===i ? 3 : 1.3)
    for(const side of [-1,1]) {
      box(x+side*69,56,29,22,18,5,steel,3)
      for(const j of [-1,1]) oval(p(x+side*69+j*5,56,35),1.8,1.3,ink)
    }
    box(x,-55,29,145,20,23,steel,4)
    led(x,-44,41,85,accent)
  })
  // Belt drive and wheel housings.
  for(let x=-495;x<520;x+=90) box(x,0,2,22,72,31,night,4)
  box(0,0,30,1052,90,12,steel,6)
  box(0,0,42,1050,87,6,night,6)
  box(0,-43,46,1045,6,6,pearl,1)
  const speed = cargo + 540
  for(let i=0;i<70;i++) {
    const x=-525+i*15+speed%15
    line(p(x,-38,48),p(x,38,48),'#6a8aac',1)
    line(p(x+2,-38,48),p(x+2,38,48),ink,1.5)
  }
  for(let i=0;i<7;i++) {
    const x=-450+i*150
    for(let k=0;k<3;k++) {
      const a=x+k*10
      path([p(a,-14,49),p(a+8,0,49),p(a,14,49)],null,'#96e9ff',2)
    }
  }
  box(0,43,33,1048,6,14,night,2)
  for(let x=-505;x<523;x+=30) {
    const [a,b]=p(x,46,39)
    oval([a,b],6,6,'#344d6d','#7796bc')
    oval([a,b],3,3,ink)
    const angle=speed/6
    line([a,b],[a+3*Math.cos(angle),b+3*Math.sin(angle)],'#b7d6ff')
  }
  led(0,47,47,1040,cyan,1.4)
  for (const x of [-523,523]) {
    box(x,0,27,14,94,23,steel,3)
    led(x,48,40,7,mint,3)
  }

  function parcel(x: number) {
    glow(p(x,4,49),78,39,'#0a112afc')
    glow(p(x,0,72),88,70,'#ffac3244')
    box(x,0,49,84,62,6,blue,5)
    box(x,0,55,79,57,3,night,4)
    led(x,31,52,42,'#fff493',3)
    box(x,0,58,62,47,42,gold,3)
    box(x,0,100,14,47,1,pearl)
    box(x,24,87,14,1,13,pearl)
    box(x-12,24,64,23,1,16,pearl,1)
    for(let i=0; i<7; i++) line(p(x-20+i*2.6,25,68),p(x-20+i*2.6,25,77),ink,i%3===0?2:1)
    label(x+18,25,72,'↑↑',12,ink)
    line(p(x+31,-19,95),p(x+31,19,95),'#8e431d',1)
  }

  // Scanner gantry with backlit slats, vertical ribs and a traversing light sheet.
  const scan = stations[0]
  box(scan,-50,49,120,15,86,blue,4)
  if (cargo < -295) parcel(cargo)
  for(const side of [-1,1]) {
    const x=scan+side*51
    box(x,53,29,29,24,104,pearl,5)
    box(x,53,29,31,26,19,blue,4)
    box(x,66,58,13,3,57,night,1)
    for(let j=0;j<5;j++) led(x,68,65+j*10,7,cyan,j===Math.floor(beat*5)?6:3)
  }
  box(scan,0,124,138,131,13,night,9)
  box(scan,0,137,141,132,15,pearl,10)
  box(scan,0,152,106,99,4,steel,6)
  box(scan,0,156,96,87,4,blue,6)
  for(let k=-1;k<=1;k++) line(p(scan-27,k*14,161),p(scan+(k===1?3:28),k*14,161),'#e2f9ff',4)
  label(scan,67,144,'INPUT',11,'#17294a')
  led(scan,66,130,77,cyan,3)
  const sx=scan-35+beat*70
  path([p(sx,-40,123),p(sx,40,123),p(sx,40,51),p(sx,-40,51)],gradient(p(sx,0,125),p(sx,0,50),'#38f6fe0d','#38f6feaa'))
  for(const z of [52,60,69]) line(p(sx,-39,z),p(sx,39,z),cyan,1.5)
  glow(p(sx,0,72),68,54,'#13caff69')

  // Two-link arm. Inverse kinematics keep the tool centred over the passing tray.
  const robot = stations[1]
  const mount = robot-96
  const base = p(mount,-45,86)
  const swing = skipProduct ? 0 : .48*Math.sin(period*Math.PI*2)
  const reach = skipProduct ? 0 : (1+Math.cos(period*Math.PI*2))*.5
  const wrist = p(robot+28*swing,0,166-reach*29)
  const vx=wrist[0]-base[0], vy=wrist[1]-base[1], dist=Math.hypot(vx,vy)
  const cosine = (87*87+dist*dist-80*80)/(2*87*dist)
  const a=Math.atan2(vy,vx)-Math.acos(Math.max(-1,Math.min(1,cosine)))
  const elbow: Point=[base[0]+87*Math.cos(a),base[1]+87*Math.sin(a)]
  cylinder(mount,-45,42,34,18,night)
  cylinder(mount,-45,60,29,8,gold)
  cylinder(mount,-45,68,26,14,steel)
  if (cargo >= -295 && cargo < 0) parcel(cargo)
  function hinge(point:Point,r:number) {
    const [x,y]=point
    oval([x+5,y-4],r+2,r+2,ink)
    oval(point,r,r,gradient([x-r,y-r],[x+r,y+r],'#f5fbff','#8daed9','#374968'),'#f6faff')
    oval(point,r*.7,r*.7,night[2])
    oval(point,r*.44,r*.44,steel[1],cyan)
    oval(point,r*.19,r*.19,ink)
  }
  function link(a:Point,b:Point,r:number) {
    c.save()
    c.translate(...a); c.rotate(Math.atan2(b[1]-a[1],b[0]-a[0]))
    const w=Math.hypot(b[0]-a[0],b[1]-a[1])
    c.lineCap='round'
    line([0,0],[w,0],'#091328',2*r+4)
    line([0,0],[w,0],gradient([0,-r],[0,r],'#ffe7a8','#ffba50','#ff9629','#ac4115'),2*r)
    line([14,-r*.65],[w-14,-r*.65],'#fff5c2',2)
    line([21,2],[w-23,2],'#84360e',5)
    line([22,1],[w-23,1],'#ffdc9a',1)
    c.restore()
  }
  const [wx,wy]=wrist
  c.beginPath(); c.moveTo(...base)
  c.bezierCurveTo(elbow[0]-94,elbow[1]-13,elbow[0]+38,elbow[1]-49,wx,wy)
  c.lineWidth=6; c.strokeStyle='#0b1426'; c.stroke()
  c.lineWidth=2; c.strokeStyle='#6d8fba'; c.stroke()
  link(base,elbow,16); link(elbow,wrist,13)
  hinge(base,22); hinge(elbow,18)
  for(const side of [-1,1]) {
    const offset=side*(27-6*reach)
    path([[wx,wy+12],[wx+offset,wy+17],[wx+offset,wy+34],[wx+offset-side*5,wy+34]],null,pearl[2],5)
    oval([wx+offset,wy+19],3.5,3.5,ink)
  }
  hinge(wrist,13)
  if(!skipProduct) glow([wx,wy+33],36,19,'#ffaf3847')

  // Floating processor on the writing station.
  const chip=stations[2], z=125+4*Math.sin(time*2)
  for(const side of [-1,1]) {
    const x=chip+side*65
    box(x,-52,40,20,24,110,steel,3)
    box(x,-52,127,24,29,28,pearl,3)
    led(x,-37,143,14,violet,4)
  }
  if (cargo >= 0 && cargo < 283) parcel(cargo)
  for(const side of [-1,1]) {
    const x=chip+side*65
    box(x,50,29,25,21,66,blue,4)
    box(x,50,89,27,25,10,pearl,4)
    led(x,61,75,14,cyan,4)
    path([p(x-9,47,96),p(x+9,47,96),p(chip+side*38,0,z+65)],'#9a7cff28')
  }
  glow(p(chip,0,z+27),138,128,'#6647ffa8')
  for(let j=0;j<4;j++) {
    const k=(time*.55+j/4)%1
    oval(p(chip,0,98+25*k),69-14*k,24-8*k,'#968fff14','#998cff88')
  }
  box(chip,0,z,85,72,74,['#f4ecff','#9876ff','#8451ff','#352199'],5)
  path([p(chip-30,37,z+6),p(chip+30,37,z+6),p(chip+35,37,z+11),p(chip+35,37,z+67),p(chip-35,37,z+67),p(chip-35,37,z+11)],'#32158392','#d7c8ff')
  label(chip,37,z+36,'AI',39,'#ffffff')
  box(chip,0,z+74,51,44,2,['#f7eeff','#b4a1ff','#998afa','#5e39bd'],3)
  for(let j=-2;j<=2;j++) {
    line(p(chip+43,j*10,z+15),p(chip+43,j*10,z+57),'#b5a7ff',2)
    line(p(chip+j*11,23,z+75),p(chip+j*11,33,z+75),'#eee4ff',2)
  }
  for(let i=0;i<25;i++) {
    const phase=(time*.38+i*.317)%1
    const x=chip+Math.cos(i*19)*84
    const [a,b]=p(x,Math.sin(i*5)*48,64+phase*145)
    c.fillStyle= i%2 ? cyan : '#f8ebff'; c.globalAlpha=Math.sin(phase*Math.PI)
    c.fillRect(a,b,2.6,2.6)
  }
  c.globalAlpha=1

  // Receiving cradle, completed sheet and inspection lamp.
  const out=stations[3]
  box(out,-8,50,116,88,21,blue,7)
  box(out,-8,71,110,84,9,night,6)
  const rise=4*Math.sin(time*1.7)
  for(let i=0;i<3;i++) box(out+i*4-4,-22+i*9,73,91,6,97+rise-i*3,
    ['#ffffff','#f2f8ff','#f5faff','#b3cfef'],2)
  const paper=out+4
  for(let i=0;i<5;i++) led(paper-(i===4?12:0),0,145+rise-i*10,i===4?39:63,i===0?'#405fbc':'#738fb6',i===0?6:3)
  if(video) {
    box(paper,4,104+rise,66,3,49,blue,3)
    path([p(paper-7,6,115+rise),p(paper+13,6,128+rise),p(paper-7,6,141+rise)],'#fff')
  }
  box(out,39,37,143,26,15,pearl,6)
  led(out,53,45,88,mint,3)
  if (cargo >= 283) parcel(cargo)
  const tick = p(out+46,3,154+rise)
  glow(tick,56,56,'#21fec886')
  oval(tick,23,23,'#0e555e','#99ffe8')
  oval(tick,19,19,'#13b395')
  path([[tick[0]-10,tick[1]],[tick[0]-3,tick[1]+7],[tick[0]+11,tick[1]-8]],null,'#ecffff',4)

  for(const [i,x] of stations.entries()) {
    box(x,65,24,98,17,19,night,3)
    vents(x-39,74,30,4)
    label(x,75,34,'0'+(i+1),13,'#e5f2ff')
    led(x+30,75,34,17,[cyan,'#ffbc60',violet,mint][i],3)
  }
  const [parcelX,parcelY]=p(cargo,0,78)
  c.restore()
  return { x: center + parcelX*scale, y: baseline + parcelY*scale, scale }
}

