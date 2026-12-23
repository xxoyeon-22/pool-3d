import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { HX, HY, R, POCKETS, CUSHIONS, HEAD, FOOT, STEP, EVERY, VMAX, canPlace } from './rules.js'
import { freeSpot } from './demo.js'

const BG = 0x0c2226
const RAIL = 1.75 // 쿠션 날에서 바깥 테두리까지
const TOP = 0.42 // 테두리 높이
const FLOOR = -7
const HIT = 0.09 // 큐가 나가서 공에 닿기까지(초)
const VIEWS = ['angle', 'top', 'cue']
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
export const COLORS = ['#f6f1e4', '#f2b90f', '#1c4fb0', '#d42a22', '#5b2a8c', '#ee6c1a', '#12764a', '#8a1f28', '#15171a']
export const colorOf = (n) => COLORS[n > 8 ? n - 8 : n]

function canvas(w, h, draw) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  draw(c.getContext('2d'), w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647

function ballTexture(n) {
  return canvas(512, 256, (g, w, h) => {
    g.fillStyle = n > 8 || !n ? COLORS[0] : colorOf(n); g.fillRect(0, 0, w, h)
    if (n > 8) { g.fillStyle = colorOf(n); g.fillRect(0, h * 0.27, w, h * 0.46) }
    for (const x of n ? [w / 4, w * 3 / 4] : [0, w / 4, w / 2, w * 3 / 4, w]) {
      g.fillStyle = n ? COLORS[0] : '#d42a22'
      g.beginPath(); g.arc(x, h / 2, n ? 35 : 9, 0, 7); g.fill()
      if (!n) continue
      g.fillStyle = '#15171a'; g.font = `700 ${n > 9 ? 40 : 48}px 'IBM Plex Sans KR', Arial, sans-serif`
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, x, h / 2 + 3)
      if (n === 6 || n === 9) g.fillRect(x - 12, h / 2 + 22, 24, 4)
    }
  })
}

/** 사각형과 포켓 원의 경계를 가운데서 본 각도별로 구한다. add면 원을 더하고 아니면 뺀다 */
function outline(hx, hy, grow, add) {
  const pts = []
  for (let i = 0; i < 2880; i++) {
    const a = (i / 2880) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
    let r = Math.min(hx / Math.max(1e-9, Math.abs(c)), hy / Math.max(1e-9, Math.abs(s)))
    for (const [px, py] of POCKETS) {
      const m = px * c + py * s, q = m * m - px * px - py * py + (hole(px) + grow) ** 2
      if (m > 0 && q > 0) r = add ? Math.max(r, m + Math.sqrt(q)) : Math.min(r, m - Math.sqrt(q))
    }
    pts.push(new THREE.Vector2(c * r, s * r))
  }
  return pts
}
/** 모서리가 둥근 직사각형 */
function rounded(shape, w, d, q) {
  shape.moveTo(-w + q, -d); shape.lineTo(w - q, -d); shape.quadraticCurveTo(w, -d, w, -d + q); shape.lineTo(w, d - q); shape.quadraticCurveTo(w, d, w - q, d)
  shape.lineTo(-w + q, d); shape.quadraticCurveTo(-w, d, -w, d - q); shape.lineTo(-w, -d + q); shape.quadraticCurveTo(-w, -d, -w + q, -d)
  return shape
}
/** 광택 있는 면에 비칠 당구장: 어두운 방, 천장 등, 벽의 네온 */
function hall() {
  const s = new THREE.Scene()
  s.background = new THREE.Color(0x0b1215)
  const card = (w, h, color, power, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }))
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m)
  }
  for (const x of [-7, 0, 7]) card(4.6, 1.5, 0xffe6bd, 26, x, 11, -4.5) // 탁자 위 등 세 개
  card(16, 0.5, 0xfff3dc, 12, 0, 9, 11)
  card(1.2, 9, 0x35c8ff, 7, -15, 4, -3); card(1.2, 9, 0xff4f9a, 2.5, 15, 4, 3)
  card(9, 0.6, 0xffb347, 9, 6, 3, -16); card(9, 0.6, 0x35c8ff, 6, -8, 3, 16)
  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0b4456 }))
  floor.position.y = -2; s.add(floor) // 공 아래쪽에 비치는 천 색
  return s
}
const hole = (px) => (px ? 0.74 : 0.62)
/** 도형(x, y)을 눕혀서 z=y가 되게 */
const lay = (geo) => geo.rotateX(Math.PI / 2)

export class Scene {
  constructor(el, { onAim, onHit, onSettle }) {
    Object.assign(this, { el, onAim, onHit, onSettle })
    this.balls = []; this.fx = []
    this.inset = { left: 0, right: 0, top: 0, bottom: 0 }
    this.idle = true; this.view = 'angle'
    this.mode = null // 'me' 내가 조준 | 'peer' 상대가 조준
    this.angle = 0; this.power = 0; this.spin = [0, 0]
    this.t = 0; this.prev = performance.now()

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    r.setPixelRatio(Math.min(devicePixelRatio, 2))
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 1.08
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFShadowMap
    el.append(r.domElement)
    const s = this.scene = new THREE.Scene()
    s.background = new THREE.Color(BG)
    s.environment = new THREE.PMREMGenerator(r).fromScene(hall(), 0.008).texture
    s.environmentIntensity = 0.75
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.5, 300)

    this.input() // OrbitControls보다 먼저
    const c = this.controls = new OrbitControls(this.camera, r.domElement)
    Object.assign(c, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minPolarAngle: 0.001, maxPolarAngle: 1.42, rotateSpeed: 0.6 })
    c.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }
    c.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE }
    c.addEventListener('start', () => { this.goal = null; this.free = true })
    r.domElement.addEventListener('wheel', () => { this.goal = null; this.free = true }, { passive: true })

    this.lights(); this.table(); this.makeBalls(); this.helpers(); this.shine()
    new ResizeObserver(() => this.resize()).observe(el)
    this.resize()
    this.setView('angle', true)
    r.setAnimationLoop(() => this.frame())
  }

  lights() {
    // 탁자 가운데가 환하고 가장자리로 갈수록 어두워지는 천장 등
    const key = new THREE.SpotLight(0xfff0d8, 4.3, 0, 0.62, 0.9, 0)
    key.position.set(-2.5, 22, -4); key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 8; key.shadow.camera.far = 45
    key.shadow.bias = -0.0003; key.shadow.normalBias = 0.02; key.shadow.radius = 3
    const cool = new THREE.DirectionalLight(0x58c8ff, 0.7), warm = new THREE.DirectionalLight(0xffa860, 0.7)
    cool.position.set(-14, 5, 10); warm.position.set(14, 6, 10)
    this.scene.add(key, key.target, cool, warm)
  }

  table() {
    const add = (geo, mat, y = 0, shadow = true) => {
      const m = new THREE.Mesh(geo, mat)
      m.position.y = y; m.castShadow = shadow; m.receiveShadow = true
      this.scene.add(m)
      return m
    }
    // 바닥: 조명 아래만 보이고 가장자리는 배경에 녹는다
    const fade = canvas(512, 512, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2)
      gr.addColorStop(0, '#fff'); gr.addColorStop(0.35, '#999'); gr.addColorStop(1, '#000')
      g.fillStyle = gr; g.fillRect(0, 0, w, w)
    })
    fade.colorSpace = THREE.NoColorSpace
    add(new THREE.CircleGeometry(46, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x16343a, roughness: 0.28, metalness: 0.2, transparent: true, alphaMap: fade }), FLOOR, false)

    // 천
    const weave = canvas(256, 256, (g, w) => {
      const r = rng(7)
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, w)
      for (let i = 0; i < 16000; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.11})`; g.fillRect(r() * w, r() * w, 1 + r() * 2, 1) }
    })
    weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.repeat.set(0.5, 0.5)
    const felt = new THREE.MeshStandardMaterial({ color: 0x0459a6, map: weave, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.25 })
    add(lay(new THREE.ShapeGeometry(new THREE.Shape(outline(HX + 0.6, HY + 0.6, 0, false)))), felt, 0, false)
    const line = new THREE.MeshBasicMaterial({ color: 0xcdf0f2, transparent: true, opacity: 0.35 })
    add(new THREE.PlaneGeometry(0.03, HY * 2).rotateX(-Math.PI / 2).translate(HEAD, 0, 0), line, 0.004, false)
    add(new THREE.CircleGeometry(0.07, 24).rotateX(-Math.PI / 2).translate(FOOT, 0, 0), line, 0.004, false)

    // 쿠션: 날이 살짝 앞으로 나온 단면
    const cush = felt.clone(); cush.color.set(0x034a8c)
    for (const p of CUSHIONS) {
      // 테두리 나무에 닿을 때까지만 (뒤쪽 점은 이미 그 안에 있다)
      const pos = [], P = (k, y, back) => { const [ax, ay] = p[k], [bx, by] = p[k === 1 ? 0 : 3], f = back; return [ax + (bx - ax) * f, y, ay + (by - ay) * f] }
      const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d)
      const n1 = P(1, 0.36, 0), n2 = P(2, 0.36, 0), t1 = P(1, TOP, 1), t2 = P(2, TOP, 1), l1 = P(1, 0.25, 0), l2 = P(2, 0.25, 0), b1 = P(1, 0, 0.35), b2 = P(2, 0, 0.35), k1 = P(1, 0, 1), k2 = P(2, 0, 1)
      quad(n1, n2, t2, t1); quad(l1, l2, n2, n1); quad(b1, b2, l2, l1)
      quad(n1, t1, k1, b1); quad(n1, b1, l1, l1); quad(n2, t2, k2, b2); quad(n2, b2, l2, l2)
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(pos.flatMap((v, i) => (i % 3 === 0 ? [v, pos[i + 2]] : [])), 2))
      g.computeVertexNormals()
      add(g, cush)
    }

    // 나무 테두리
    const wood = canvas(1024, 1024, (g, w) => {
      const r = rng(99)
      g.fillStyle = '#4a160d'; g.fillRect(0, 0, w, w)
      for (let i = 0; i < 260; i++) {
        g.strokeStyle = r() < 0.6 ? `rgba(16,4,2,${r() * 0.4})` : `rgba(170,70,32,${r() * 0.3})`
        g.lineWidth = 0.6 + r() * 5
        const y = r() * w, a = r() * 6
        g.beginPath(); for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 150 + a) * 5); g.stroke()
      }
    })
    wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(0.09, 0.16)
    const lac = new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.05 })
    const W = HX + RAIL, D = HY + RAIL, sh = rounded(new THREE.Shape(), W, D, 0.9)
    sh.holes.push(new THREE.Path(outline(HX + 0.48, HY + 0.48, 0.1, true).reverse()))
    add(lay(new THREE.ExtrudeGeometry(sh, { depth: 1.0, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 3, curveSegments: 12 })), lac, TOP - 0.07 + 0.01)
    add(new RoundedBoxGeometry(W * 2 - 1.2, 1.7, D * 2 - 1.2, 4, 0.2), lac, -2.55)
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      const leg = add(new THREE.LatheGeometry([[0, 0], [0.55, 0], [0.6, 0.3], [0.45, 0.7], [0.62, 2.4], [0.85, 3.8], [0, 3.8]].map((p) => new THREE.Vector2(...p)), 32), lac, FLOOR)
      leg.position.x = x * 8.6; leg.position.z = z * 4
    }

    // 황동 장식: 윗면 상감 줄, 옆면 띠, 다리 끝
    const brass = new THREE.MeshPhysicalMaterial({ color: 0xffc35a, metalness: 1, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.05, envMapIntensity: 1.7, emissive: 0x7a4a08, emissiveIntensity: 0.75 })
    const band = (o, wide, h, y, q) => {
      const g = rounded(new THREE.Shape(), W + o, D + o, q); g.holes.push(rounded(new THREE.Path(), W + o - wide, D + o - wide, q - wide))
      return add(lay(new THREE.ExtrudeGeometry(g, { depth: h, bevelEnabled: false, curveSegments: 16 })), brass, y, false)
    }
    band(-0.26, 0.06, 0.02, TOP + 0.022, 0.8)
    band(0.1, 0.2, 0.1, TOP - 0.42, 1); band(0.1, 0.2, 0.05, TOP - 0.62, 1)
    for (const x of [-1, 1]) for (const z of [-1, 1]) add(new THREE.CylinderGeometry(0.62, 0.68, 0.45, 32).translate(x * 8.6, 0.22, z * 4), brass, FLOOR)

    // 탁자 밑 LED와 바닥에 번지는 빛
    const led = new THREE.Mesh(new RoundedBoxGeometry(W * 2 - 1.1, 0.07, D * 2 - 1.1, 2, 0.03), new THREE.MeshBasicMaterial({ color: 0x6fe3ff, toneMapped: false }))
    led.position.y = -3.42; this.scene.add(led)
    const spill = canvas(1024, 640, (g, w, h) => {
      g.shadowColor = '#fff'; g.fillStyle = '#fff'
      for (const [b, a] of [[190, 0.6], [110, 0.6]]) { g.globalAlpha = a; g.shadowBlur = b; g.shadowOffsetX = w * 2; g.fillRect(w * 0.27 - w * 2, h * 0.33, w * 0.46, h * 0.34) }
    })
    const glow = this.glow = new THREE.Mesh(new THREE.PlaneGeometry(44, 27.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: spill, color: 0x19a5d8, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
    glow.position.y = FLOOR + 0.02; this.scene.add(glow)

    // 포켓 속과 가죽
    const dark = new THREE.MeshBasicMaterial({ color: 0x030405, side: THREE.DoubleSide })
    const hide = new THREE.MeshStandardMaterial({ color: 0x1a1512, roughness: 0.55, side: THREE.DoubleSide })
    for (const [x, y] of POCKETS) {
      const r = hole(x), out = x ? Math.atan2(Math.sign(x), Math.sign(y)) : y > 0 ? 0 : Math.PI, arc = x ? 3.7 : 3.1
      const cup = add(new THREE.CylinderGeometry(r, r * 0.92, 1.5, 48, 1, true).translate(x, -0.75, y), dark, -0.005)
      cup.receiveShadow = false
      add(new THREE.CircleGeometry(r, 32).rotateX(-Math.PI / 2).translate(x, -1.5, y), dark, 0).receiveShadow = false
      add(new THREE.CylinderGeometry(r, r, TOP + 0.05, 40, 1, true, out - arc / 2, arc).translate(x, TOP / 2, y), hide, 0, false)
      // 포켓을 감싸는 황동 테
      const cap = new THREE.Shape(), a0 = Math.PI / 2 - out - arc / 2 + 0.12, a1 = a0 + arc - 0.24
      cap.absarc(0, 0, r + 0.3, a0, a1, false); cap.absarc(0, 0, r + 0.01, a1, a0, true)
      add(lay(new THREE.ExtrudeGeometry(cap, { depth: 0.05, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 4, curveSegments: 40 })).translate(x, 0, y), brass, TOP + 0.09)
    }

    // 조준 기준점(다이아몬드)
    const pearl = new THREE.MeshStandardMaterial({ color: 0xfff6e0, roughness: 0.12, metalness: 0.1, emissive: 0x6b6250 })
    const mark = (x, z) => add(new THREE.CircleGeometry(0.085, 4).rotateX(-Math.PI / 2).scale(x > HX || x < -HX ? 1.5 : 1, 1, x > HX || x < -HX ? 1 : 1.5).translate(x, 0, z), pearl, TOP + 0.014, false)
    for (const s of [-1, 1]) {
      for (const i of [-3, -2, -1, 1, 2, 3]) mark((i * HX) / 4, s * (HY + 1.15))
      for (const i of [-1, 0, 1]) mark(s * (HX + 1.15), (i * HY) / 2)
    }
  }

  makeBalls() {
    const geo = new THREE.SphereGeometry(R, 40, 28)
    this.pool = Array.from({ length: 16 }, (_, n) => {
      const m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map: ballTexture(n), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.25 }))
      m.castShadow = m.receiveShadow = true; m.visible = false
      this.scene.add(m)
      return m
    })
    // 글꼴이 늦게 오면 숫자를 다시 그린다
    document.fonts?.load("700 40px 'IBM Plex Sans KR'", '0123456789').then((f) => { if (f.length) this.pool.forEach((m, n) => { m.material.map.dispose(); m.material.map = ballTexture(n) }) }).catch(() => {})
  }

  helpers() {
    const flat = (geo, color, opacity) => {
      const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }))
      m.visible = false; m.renderOrder = 1
      this.scene.add(m)
      return m
    }
    const bar = () => new THREE.PlaneGeometry(1, 0.055).translate(0.5, 0, 0)
    this.gLine = flat(bar(), 0xffffff, 0.85) // 흰 공이 갈 길
    this.gBall = flat(new THREE.RingGeometry(R - 0.045, R, 48), 0xffffff, 0.95)
    this.gObj = flat(bar(), 0xffcf4a, 0.95) // 맞은 공이 갈 길
    this.gCue = flat(bar(), 0xffffff, 0.4) // 맞힌 뒤 흰 공이 갈 길
    this.handRing = flat(new THREE.RingGeometry(R + 0.12, R + 0.2, 48), 0xffcf4a, 0.9)
    this.marks = Array.from({ length: 15 }, () => flat(new THREE.RingGeometry(R + 0.05, R + 0.11, 40), 0xffcf4a, 0.7))

    const g = this.stick = new THREE.Group(), M = (c, r) => new THREE.MeshPhysicalMaterial({ color: c, roughness: r, clearcoat: 0.6 })
    // 큐 끝이 원점, 몸통은 -x로 뻗는다
    let at = 0
    for (const [len, a, b, c, ro] of [[0.05, 0.06, 0.063, 0x2f78c4, 0.9], [0.2, 0.063, 0.065, 0xf4efe2, 0.3], [7, 0.065, 0.115, 0xd9ab6b, 0.4], [0.16, 0.118, 0.12, 0xf4efe2, 0.3], [3.2, 0.12, 0.15, 0x14181b, 0.35], [2.6, 0.15, 0.165, 0x5b2413, 0.35], [0.12, 0.165, 0.15, 0x0b0b0b, 0.8]]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(a, b, len, 24).rotateZ(-Math.PI / 2).translate(-at - len / 2, 0, 0), M(c, ro))
      m.castShadow = true; g.add(m); at += len
    }
    g.visible = false
    this.scene.add(g)
  }

  /** 반짝임, 공 들어갈 때 금가루, 큐 시점에서 보이는 당구장 배경 */
  shine() {
    const add = (map, color, opacity = 1) => {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
      this.scene.add(m); return m
    }
    const star = canvas(128, 128, (g) => {
      const c = g.createRadialGradient(64, 64, 0, 64, 64, 26)
      c.addColorStop(0, '#fff'); c.addColorStop(0.25, 'rgba(255,255,255,.55)'); c.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = c; g.fillRect(0, 0, 128, 128)
      for (const k of [0, 1]) {
        g.save(); g.translate(64, 64); g.rotate((k * Math.PI) / 2)
        const l = g.createLinearGradient(-62, 0, 62, 0)
        l.addColorStop(0, 'rgba(255,255,255,0)'); l.addColorStop(0.5, '#fff'); l.addColorStop(1, 'rgba(255,255,255,0)')
        g.fillStyle = l; g.beginPath(); g.moveTo(-62, 0); g.lineTo(0, 2.6); g.lineTo(62, 0); g.lineTo(0, -2.6); g.fill(); g.restore()
      }
    })
    const soft = canvas(64, 64, (g) => {
      const c = g.createRadialGradient(32, 32, 0, 32, 32, 32)
      c.addColorStop(0, '#fff'); c.addColorStop(0.75, 'rgba(255,255,255,.75)'); c.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = c; g.fillRect(0, 0, 64, 64)
    })
    // 황동과 공에서 번갈아 반짝
    const spots = POCKETS.flatMap(([x, y]) => { const r = hole(x) + 0.2, d = Math.hypot(x, y); return [[x + (x / d) * r, TOP + 0.2, y + (y / d) * r]] })
      .concat([[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [x * (HX + 1.3), TOP + 0.1, z * (HY + 1.3)]))
    this.twinkles = spots.map((p, i) => { const m = add(star, 0xffe2a0); m.position.set(...p); m.userData = { at: i * 1.7, every: 5 + (i * 2.3) % 4 }; return m })
    this.ballStar = add(star, 0xffffff); this.ballStar.userData = { n: -1, t: 1 }
    this.dust = Array.from({ length: 48 }, (_, i) => { const m = add(star, i % 3 ? 0xffc94f : 0xfff3cf); m.visible = false; return m })
    this.flash = add(soft, 0xffc04a); this.flash.visible = false

    const back = this.back = new THREE.Group(), r = rng(31)
    for (let i = 0; i < 110; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: [0xffb347, 0x35c8ff, 0xff4f9a, 0xffe2a8][i % 4], opacity: 0.12 + r() * 0.4, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
      const a = (i / 110) * Math.PI * 2 + r() * 0.1, d = 38 + r() * 14
      m.position.set(Math.cos(a) * d, r() * 11 - 5, Math.sin(a) * d); m.scale.setScalar(1 + r() * 2.8); back.add(m)
    }
    const shade = new THREE.MeshPhysicalMaterial({ color: 0x0d5b46, roughness: 0.2, clearcoat: 1, side: THREE.DoubleSide }), bulb = new THREE.MeshBasicMaterial({ color: 0xfff0cf, toneMapped: false }), rod = new THREE.MeshStandardMaterial({ color: 0xffc35a, metalness: 1, roughness: 0.2 })
    for (const x of [-6, 0, 6]) {
      const s = new THREE.Mesh(new THREE.LatheGeometry([[1.7, 0], [1.55, 0.35], [0.9, 0.9], [0.3, 1.15], [0.25, 1.4]].map((p) => new THREE.Vector2(...p)), 40), shade)
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.55, 24, 16), bulb), h = add(soft, 0xffd890, 0.22)
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 14, 8), rod)
      s.position.set(x, 7.4, 0); b.position.set(x, 7.65, 0); h.position.set(x, 7.4, 0); h.scale.setScalar(6); w.position.set(x, 15.7, 0)
      back.add(s, b, h, w)
    }
    back.visible = false; this.scene.add(back)
  }
  /** 공이 들어간 포켓에서 금가루가 튄다 */
  burst(k) {
    if (calm) return
    const [x, z] = POCKETS[k]
    this.flash.visible = true; this.flash.position.set(x, TOP + 0.3, z); this.flash.userData.t = 0
    let n = 16
    for (const m of this.dust) if (!m.visible && n-- > 0) {
      const a = Math.random() * 6.28, v = 1 + Math.random() * 3
      m.visible = true; m.position.set(x, TOP, z)
      m.userData = { t: 0, life: 0.6 + Math.random() * 0.6, v: new THREE.Vector3(Math.cos(a) * v, 4 + Math.random() * 5, Math.sin(a) * v), s: 0.25 + Math.random() * 0.45 }
    }
  }
  sparkle(dt) {
    // 비스듬히·위에서 볼 때는 등이 탁자를 가리므로 큐 시점에서만 보인다
    this.back.visible = !this.idle && this.camera.position.y < 6.5
    if (calm) { for (const m of [...this.twinkles, this.ballStar]) m.visible = false; return }
    const pulse = (m, u, size) => { const k = u > 0 && u < 1 ? Math.sin(u * Math.PI) : 0; m.visible = k > 0.01; m.scale.setScalar(Math.max(0.01, size * k)); m.material.rotation = u * 0.7 }
    for (const m of this.twinkles) pulse(m, ((this.t + m.userData.at) % m.userData.every) / 0.8, 1.5)
    const b = this.ballStar.userData
    b.t += dt / 0.7
    if (b.t > 1.6) { const on = this.balls.flatMap((o, i) => (o.on ? [i] : [])); b.n = on[Math.floor(Math.random() * on.length)] ?? -1; b.t = 0 }
    if (b.n >= 0 && this.pool[b.n].visible) {
      const p = this.pool[b.n].position, d = this.camera.position.clone().sub(p).normalize().add(new THREE.Vector3(-0.1, 0.95, -0.2)).normalize()
      this.ballStar.position.copy(p).addScaledVector(d, R * 1.08)
      pulse(this.ballStar, b.t, 0.95)
    } else this.ballStar.visible = false
    for (const m of this.dust) if (m.visible) {
      const u = m.userData; u.t += dt; u.v.y -= 14 * dt
      m.position.addScaledVector(u.v, dt); m.scale.setScalar(Math.max(0.01, u.s * (1 - u.t / u.life))); m.material.rotation += dt * 5
      if (u.t >= u.life) m.visible = false
    }
    if (this.flash.visible) {
      const u = (this.flash.userData.t += dt * 2.4)
      this.flash.scale.setScalar(1.2 + u * 2.2); this.flash.material.opacity = Math.max(0, 0.6 * (1 - u)); if (u >= 1) this.flash.visible = false
    }
    this.glow.material.opacity = 0.9 + Math.sin(this.t * 0.9) * 0.08
  }

  // ---------- 상태 반영 ----------
  at(m, x, y) { m.position.set(x, R, y) }
  /** 애니메이션 없이 그대로 놓는다 */
  place0(balls) {
    this.play = null; this.fx = []; this.jab = null
    this.balls = balls
    this.pool.forEach((m, n) => {
      const o = balls[n]
      m.visible = !!o?.on
      if (o) this.at(m, o.x, o.y)
      if (n) m.quaternion.setFromEuler(new THREE.Euler(((n * 37) % 20) / 14 - 0.2, ((n * 53) % 63) / 10, ((n * 29) % 10) / 14))
    })
  }
  /** simulate(record) 결과를 재생 */
  run(sim, shot, next) {
    if (this.play) this.finish()
    const o = sim.frames[0]
    this.balls = this.balls.map((b, i) => ({ ...b, x: o[i][0], y: o[i][1], on: i ? b.on : true }))
    this.pool[0].visible = true; this.at(this.pool[0], o[0][0], o[0][1])
    this.angle = Math.atan2(shot.dy, shot.dx); this.spin = [shot.side, shot.top]
    this.jab = { t: 0, x: o[0][0], y: o[0][1], back: 0.35 + this.power * 2 }
    this.mode = null; this.next = next
    this.play = { sim, t: -HIT, e: 0 }
    if (calm) this.finish()
  }
  get busy() { return !!this.play }
  finish() {
    this.play = null
    this.balls = this.next
    this.balls.forEach((o, i) => { this.pool[i].visible = o.on || this.fx.some((f) => f.m === this.pool[i]); if (o.on) this.at(this.pool[i], o.x, o.y) })
    this.fx = this.fx.filter((f) => !this.balls[this.pool.indexOf(f.m)].on)
    this.onSettle()
  }

  /** 조준 시작. hand면 흰 공도 옮길 수 있다 */
  setTurn(mode, { hand = null, targets = [] } = {}) {
    this.mode = mode; this.hand = hand; this.targets = targets
    this.power = 0; this.spin = [0, 0]; this.drag = null; this.jab = null
    if (!mode) return
    if (hand) {
      const c = this.balls[0], [x, y] = canPlace(this.balls, hand, c.x, c.y) ? [c.x, c.y] : freeSpot(this.balls, hand)
      this.moveCue(x, y)
    }
    // 노릴 수 있는 가장 가까운 공 쪽을 보고 시작
    const c = this.balls[0], n = [...targets].sort((a, b) => this.gap(a) - this.gap(b))[0]
    if (n) this.angle = Math.atan2(this.balls[n].y - c.y, this.balls[n].x - c.x)
    this.peer = null
    if (this.view === 'cue') this.setView('cue')
    this.onAim()
  }
  gap(n) { return Math.hypot(this.balls[n].x - this.balls[0].x, this.balls[n].y - this.balls[0].y) }
  moveCue(x, y) {
    this.balls = this.balls.map((o, i) => (i ? o : { x, y, on: true }))
    this.pool[0].visible = true; this.at(this.pool[0], x, y)
  }
  turnAim(d) { if (this.mode === 'me') { this.angle += d; this.onAim() } }
  /** 상대가 조준하는 모습 */
  setPeer([a, x, y, p]) {
    if (this.mode !== 'peer') return
    this.peer = { a: a / 1000, p: Math.max(0, Math.min(1, p / 100)) }
    if (this.hand && canPlace(this.balls, this.hand, x / 1000, y / 1000)) this.moveCue(x / 1000, y / 1000)
  }
  shot(p) {
    const c = this.balls[0]
    return { dx: Math.cos(this.angle), dy: Math.sin(this.angle), p, side: this.spin[0], top: this.spin[1], ...(this.hand ? { x: c.x, y: c.y } : {}) }
  }

  /** 조준선: 흰 공이 처음 닿는 곳 */
  guide() {
    const c = this.balls[0], ux = Math.cos(this.angle), uy = Math.sin(this.angle)
    let d = Math.min((ux > 0 ? HX - R - c.x : R - HX - c.x) / (ux || 1e-9), (uy > 0 ? HY - R - c.y : R - HY - c.y) / (uy || 1e-9)), hit = 0
    this.balls.forEach((o, i) => {
      if (!i || !o.on) return
      const fx = o.x - c.x, fy = o.y - c.y, m = fx * ux + fy * uy, h = 4 * R * R - (fx * fx + fy * fy - m * m)
      if (m > 0 && h > 0 && m - Math.sqrt(h) < d) { d = Math.max(0, m - Math.sqrt(h)); hit = i }
    })
    const put = (m, x, y, a, len) => { m.visible = len > 0.02; m.position.set(x, 0.02, y); m.rotation.y = -a; m.scale.x = Math.max(0.001, len) }
    const gx = c.x + ux * d, gy = c.y + uy * d, bad = hit && !this.targets.includes(hit)
    put(this.gLine, c.x + ux * R, c.y + uy * R, this.angle, d - 2 * R)
    this.gBall.visible = true; this.gBall.position.set(gx, 0.021, gy)
    this.gBall.material.color.set(bad ? 0xff5a48 : 0xffffff)
    this.gObj.visible = this.gCue.visible = false
    if (hit) {
      const o = this.balls[hit], a = Math.atan2(o.y - gy, o.x - gx), cut = Math.cos(a - this.angle), side = Math.sin(this.angle - a)
      this.gObj.material.color.set(bad ? 0xff5a48 : 0xffcf4a)
      put(this.gObj, o.x + Math.cos(a) * R, o.y + Math.sin(a) * R, a, 0.3 + 1.9 * cut)
      put(this.gCue, gx, gy, a + (side > 0 ? 1 : -1) * Math.PI / 2, 1.5 * Math.abs(side))
    }
  }

  // ---------- 카메라 ----------
  setIdle(v) { this.idle = v; this.controls.enabled = !v }
  setInset(i) { this.inset = { ...this.inset, ...i }; this.resize() }
  nextView() { this.setView(VIEWS[(VIEWS.indexOf(this.view) + 1) % 3]) }
  setView(view, now = false) {
    this.view = view; this.free = false
    this.goal = this.pose()
    if (now || calm) { this.snapTo(this.goal, 1); this.goal = null }
  }
  get tall() { return this.vh > this.vw }
  pose() {
    if (this.view === 'cue' && !this.idle) {
      const c = this.balls[0] ?? { x: 0, y: 0 }, ux = Math.cos(this.angle), uy = Math.sin(this.angle), b = this.tall ? 9.5 : 7
      return { p: new THREE.Vector3(c.x - ux * b, b * 0.36, c.y - uy * b), t: new THREE.Vector3(c.x + ux * 2.5, 0, c.y + uy * 2.5) }
    }
    const top = this.view === 'top' && !this.idle, sway = this.idle && !calm ? Math.sin(this.t * 0.2) * 0.28 : 0
    const polar = top ? 0.001 : this.tall ? 0.5 : 0.72, th = (this.tall ? -Math.PI / 2 : 0) + sway
    const dir = new THREE.Vector3().setFromSphericalCoords(1, polar, th)
    return { p: dir.clone().multiplyScalar(this.fit(polar, this.tall)), t: new THREE.Vector3() }
  }
  /** 탁자가 화면 안쪽 영역에 꼭 맞는 거리 */
  fit(polar, tall) {
    const tan = Math.tan((this.camera.fov * Math.PI) / 360), kx = tan * (this.vw / this.h), ky = tan * (this.vh / this.h)
    const [a, b] = tall ? [HY + RAIL + 0.25, HX + RAIL + 0.25] : [HX + RAIL + 0.4, HY + RAIL + 0.4], c = Math.cos(polar), s = Math.sin(polar)
    let d = 0
    for (const z of [-b, b]) for (const y of [-0.6, TOP]) {
      const depth = z * s + y * c, up = Math.abs(y * s - z * c)
      d = Math.max(d, depth + a / kx, depth + up / ky)
    }
    return d
  }
  snapTo({ p, t }, k) {
    const c = this.controls
    c.target.lerp(t, k)
    // 가운데를 도는 느낌이 나도록 각도와 거리를 따로 섞는다
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.look ?? c.target)), to = new THREE.Spherical().setFromVector3(p.clone().sub(t))
    const dt = Math.atan2(Math.sin(to.theta - from.theta), Math.cos(to.theta - from.theta))
    this.camera.position.setFromSphericalCoords(from.radius + (to.radius - from.radius) * k, from.phi + (to.phi - from.phi) * k, from.theta + dt * k).add(c.target)
    this.camera.lookAt(c.target)
    this.look = c.target.clone()
    return Math.abs(to.radius - from.radius) * 0.05 + Math.abs(to.phi - from.phi) + Math.abs(dt) + c.target.distanceTo(t)
  }
  resize() {
    const w = this.w = this.el.clientWidth || 1, h = this.h = this.el.clientHeight || 1
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    const { left, right, top, bottom } = this.inset
    this.vw = Math.max(120, w - left - right); this.vh = Math.max(120, h - top - bottom)
    this.camera.setViewOffset(w, h, -(left - right) / 2, -(top - bottom) / 2, w, h)
    this.controls.minDistance = 4; this.controls.maxDistance = this.fit(0, this.tall) * 1.4
    if (this.ready) this.setView(this.view, this.idle)
    this.ready = true
  }

  // ---------- 입력 ----------
  input() {
    const el = this.renderer.domElement, ray = new THREE.Raycaster(), v = new THREE.Vector2(), hit = new THREE.Vector3()
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -R)
    const floor = (e) => {
      const r = el.getBoundingClientRect()
      v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(v, this.camera)
      return ray.ray.intersectPlane(plane, hit) ? [hit.x, hit.z] : null
    }
    const near = (p) => this.mode === 'me' && this.hand && p && Math.hypot(p[0] - this.balls[0].x, p[1] - this.balls[0].y) < 1
    const bearing = (p) => Math.atan2(p[1] - this.balls[0].y, p[0] - this.balls[0].x)
    const ids = new Set()
    this.el.addEventListener('pointerdown', (e) => {
      ids.add(e.pointerId)
      if (ids.size > 1) { this.drag = null; return } // 두 손가락은 시점 조작
      if (this.mode !== 'me' || e.button !== 0) return
      const p = floor(e)
      this.drag = near(p) ? { type: 'ball', id: e.pointerId } : { type: 'aim', id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, last: p && bearing(p), moved: false }
    }, true)
    addEventListener('pointermove', (e) => {
      const d = this.drag
      if (!d) {
        if (e.target === el && e.pointerType === 'mouse') el.style.cursor = near(floor(e)) ? 'grab' : this.mode === 'me' ? 'crosshair' : ''
        return
      }
      if (e.pointerId !== d.id) return
      const p = floor(e)
      if (d.type === 'ball') {
        if (!p) return
        const x = Math.max(R - HX, Math.min(this.hand === 'head' ? HEAD : HX - R, p[0])), y = Math.max(R - HY, Math.min(HY - R, p[1]))
        if (canPlace(this.balls, this.hand, x, y)) { this.moveCue(x, y); this.onAim() }
        return
      }
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
      d.moved = true
      if (this.view === 'cue' && !this.free) this.angle += (e.clientX - d.lx) * 0.0022
      else if (p) {
        // 끈 각도의 절반만 돌려서 손가락으로도 세밀하게 겨눈다
        const b = bearing(p)
        if (d.last != null) this.angle += Math.atan2(Math.sin(b - d.last), Math.cos(b - d.last)) * 0.5
        d.last = b
      }
      d.lx = e.clientX
      this.onAim()
    })
    const up = (e) => {
      ids.delete(e.pointerId)
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.drag = null
      if (e.type === 'pointerup' && d.type === 'aim' && !d.moved && this.mode === 'me') {
        const p = floor(e)
        if (p && Math.hypot(p[0] - this.balls[0].x, p[1] - this.balls[0].y) > R) { this.angle = bearing(p); this.onAim() }
      }
    }
    addEventListener('pointerup', up); addEventListener('pointercancel', up)
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  roll(m, [, , px, py, q], dt) {
    const p = Math.hypot(px, py)
    if (p > 0.01) m.rotateOnWorldAxis(new THREE.Vector3(py / p, 0, -px / p), (p / R) * dt)
    if (q) m.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), (-q / R) * dt)
  }

  frame() {
    const now = performance.now(), real = Math.min((now - this.prev) / 1000, 0.25), dt = Math.min(real, 0.05)
    this.t += dt; this.prev = now
    if (this.jab) this.jab.t += real
    if (this.play) {
      const P = this.play, { sim } = P
      P.t += real
      if (P.t > 0) {
        if (!P.struck) { P.struck = true; this.onHit('cue', Math.hypot(sim.frames[1]?.[0][0] - sim.frames[0][0][0], sim.frames[1]?.[0][1] - sim.frames[0][0][1]) * 60 / VMAX || 0) }
        while (P.e < sim.events.length && sim.events[P.e].t <= P.t) {
          const ev = sim.events[P.e++]
          if (ev.type === 'pocket') {
            const m = this.pool[ev.i]
            this.at(m, ev.x, ev.y)
            this.balls = this.balls.map((o, i) => (i === ev.i ? { ...o, on: false } : o))
            this.fx.push({ m, h: ev.hole, v: new THREE.Vector3(ev.vx * 0.5, 0, ev.vy * 0.5) })
            this.burst(ev.hole)
            this.onHit('pocket', Math.min(1, Math.hypot(ev.vx, ev.vy) / 30))
          } else this.onHit(ev.type, ev.v / VMAX)
        }
        const f = P.t / (STEP * EVERY), k = Math.min(sim.frames.length - 1, Math.floor(f)), A = sim.frames[k], B = sim.frames[Math.min(sim.frames.length - 1, k + 1)], u = Math.min(1, f - Math.floor(f))
        this.balls.forEach((o, i) => {
          if (!o.on) return
          this.at(this.pool[i], A[i][0] + (B[i][0] - A[i][0]) * u, A[i][1] + (B[i][1] - A[i][1]) * u)
          if (P.t < sim.dur) this.roll(this.pool[i], A[i], real)
        })
        if (P.t >= sim.dur + 0.35 && !this.fx.length) this.finish()
      }
    }
    // 포켓으로 떨어지는 공
    for (const f of this.fx) {
      const [hx, hy] = POCKETS[f.h], lim = hole(hx) - R * 0.9
      f.v.y -= 40 * dt
      f.m.position.addScaledVector(f.v, dt)
      const dx = f.m.position.x - hx, dz = f.m.position.z - hy, d = Math.hypot(dx, dz)
      if (d > lim) { f.m.position.x = hx + (dx / d) * lim; f.m.position.z = hy + (dz / d) * lim; f.v.x *= 0.5; f.v.z *= 0.5 }
      if (f.m.position.y < -1.7) { f.m.visible = false; f.done = true }
    }
    this.fx = this.fx.filter((f) => !f.done)

    // 조준 표시
    const aim = this.mode && this.balls[0]?.on ? this.mode : null
    if (aim === 'peer' && this.peer) {
      const k = 1 - Math.exp(-dt * 9), d = this.peer.a - this.angle
      this.angle += Math.atan2(Math.sin(d), Math.cos(d)) * k
      this.power += (this.peer.p - this.power) * k
    }
    for (const m of [this.gLine, this.gBall, this.gObj, this.gCue]) m.visible = false
    if (aim === 'me') this.guide()
    this.handRing.visible = aim === 'me' && !!this.hand
    if (this.handRing.visible) { this.handRing.position.set(this.balls[0].x, 0.018, this.balls[0].y); this.handRing.material.opacity = calm ? 0.8 : 0.6 + Math.sin(this.t * 4) * 0.3 }
    const show = aim === 'me' && this.targets.length < this.balls.filter((o) => o.on).length - 1 ? this.targets : []
    this.marks.forEach((m, k) => { const o = this.balls[show[k]]; m.visible = !!o; if (o) m.position.set(o.x, 0.015, o.y) })
    const j = this.jab
    this.stick.visible = !!aim || (!!j && j.t < 0.45)
    if (this.stick.visible) {
      const c = aim ? this.balls[0] : j, ux = Math.cos(this.angle), uy = Math.sin(this.angle)
      const back = aim ? R + 0.12 + this.power * 2.4 : j.t < HIT ? R + j.back * (1 - j.t / HIT) : R - 0.1 + (j.t - HIT) * 1.5
      // 쿠션이 바로 뒤에 있으면 큐를 더 세운다
      const wall = Math.min((ux > 0 ? c.x + HX : HX - c.x) / Math.max(1e-6, Math.abs(ux)), (uy > 0 ? c.y + HY : HY - c.y) / Math.max(1e-6, Math.abs(uy)))
      const tilt = Math.max(0.06, Math.atan(0.42 / (wall + 0.25)))
      const [sd, tp] = this.spin, h = R * (1 + tp / 100)
      this.stick.position.set(c.x - ux * back * Math.cos(tilt) - uy * R * sd / 100, h + back * Math.sin(tilt), c.y - uy * back * Math.cos(tilt) + ux * R * sd / 100)
      this.stick.rotation.set(0, -this.angle, -tilt, 'YXZ')
    }

    // 카메라
    if (this.idle) this.snapTo(this.pose(), Math.min(1, dt * 1.5))
    else if (this.view === 'cue' && !this.free && this.mode) this.snapTo(this.pose(), 1 - Math.exp(-dt * 7))
    else if (this.goal) { if (this.snapTo(this.goal, 1 - Math.exp(-dt * 6)) < 0.004) { this.snapTo(this.goal, 1); this.goal = null } }
    else { this.controls.update(); this.look = this.controls.target.clone() }
    this.sparkle(dt)
    this.renderer.render(this.scene, this.camera)
  }
}
