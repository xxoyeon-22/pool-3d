// 포켓볼 물리와 룰. 두 사람이 "어떻게 쳤는지"만 주고받고 각자 계산하므로 결과가 항상 같아야 한다.
// 그래서 고정 간격, 사칙연산과 Math.sqrt만 쓴다(sin·hypot 등은 브라우저마다 다를 수 있음). 길이 1 = 약 10cm.
export const HX = 10 // 쿠션 안쪽 절반 길이
export const HY = 5
export const R = 0.28
export const VMAX = 75
export const HEAD = -5 // 브레이크 때 흰 공은 이 선 뒤에 놓는다
export const FOOT = 5
export const STEP = 1 / 960
export const EVERY = 16 // 기록은 60fps
export const MAX_SPIN = 50 // 당점: 반지름의 50%까지
const SLIDE = 19.6, ROLL = 2, SPIN_DECAY = 6
const BALL_E = 0.95, RAIL_E = 0.8, JAW_E = 0.55, RAIL_MU = 0.18
const MAX_SHOTS = 300, MAX_STEPS = 40 * 960

export const RULES = { eight: { name: '에잇볼', n: 16 }, nine: { name: '나인볼', n: 10 } }

// 포켓: [x, y, 빠지는 반경]
const C = 0.9, S = 0.68
export const POCKETS = []
for (const y of [-1, 1]) {
  for (const x of [-1, 1]) POCKETS.push([x * (HX + 0.3), y * (HY + 0.3), 0.62])
  POCKETS.push([0, y * (HY + 0.55), 0.5])
}
// 쿠션: [ax, ay, bx, by, 반발]. 날 6개와 포켓 입구 비스듬한 면 12개
const L = 0.8
export const CUSHIONS = [] // 그리기용 다각형 [뒤, 날, 날, 뒤]
for (const y of [-1, 1]) for (const x of [-1, 1]) {
  CUSHIONS.push([[x * (S - 0.24 * L), y * (HY + 0.97 * L)], [x * S, y * HY], [x * (HX - C), y * HY], [x * (HX - C + 0.79 * L), y * (HY + 0.62 * L)]])
}
for (const x of [-1, 1]) {
  CUSHIONS.push([[x * (HX + 0.62 * L), -HY + C - 0.79 * L], [x * HX, -HY + C], [x * HX, HY - C], [x * (HX + 0.62 * L), HY - C + 0.79 * L]])
}
const SEGS = CUSHIONS.flatMap((p) => [0, 1, 2].map((i) => [...p[i], ...p[i + 1], i === 1 ? RAIL_E : JAW_E]))

function rack(rule) {
  const rows = rule === 'nine' ? [[1], [2, 3], [4, 9, 5], [6, 7], [8]] : [[1], [9, 2], [10, 8, 3], [4, 14, 7, 11], [12, 6, 15, 13, 5]]
  const b = Array.from({ length: RULES[rule].n }, () => ({ x: HEAD - 1.5, y: 0, on: true }))
  rows.forEach((row, i) => row.forEach((n, k) => {
    b[n] = { x: FOOT + i * R * 1.7355, y: (k - (row.length - 1) / 2) * R * 2.004, on: true }
  }))
  return b
}

/**
 * 한 번 친 결과. 공마다 v(속도), p(바닥에 닿는 회전, p==v면 구르는 중), q(옆회전)를 가진다.
 * record면 재생용 frames/events도 만든다.
 */
export function simulate(balls, shot, record = false) {
  const s = balls.map((o) => ({ x: o.x, y: o.y, on: o.on, vx: 0, vy: 0, px: 0, py: 0, q: 0 }))
  const frames = [], events = [], potted = []
  let first = 0, rail = false, n = 0
  const cue = s[0]
  if (shot.x !== undefined) { cue.x = shot.x; cue.y = shot.y; cue.on = true }
  const len = Math.sqrt(shot.dx * shot.dx + shot.dy * shot.dy), ux = shot.dx / len, uy = shot.dy / len, V = (VMAX * shot.p) / 1000
  cue.vx = ux * V; cue.vy = uy * V
  cue.px = cue.vx * 2.5 * (shot.top / 100); cue.py = cue.vy * 2.5 * (shot.top / 100)
  cue.q = -2.5 * V * (shot.side / 100)
  const snap = () => frames.push(s.map((o) => [o.x, o.y, o.px, o.py, o.q]))
  if (record) snap()
  for (; n < MAX_STEPS; n++) {
    let moving = false
    for (let i = 0; i < s.length; i++) {
      const o = s[i]
      if (!o.on || (o.vx === 0 && o.vy === 0 && o.px === 0 && o.py === 0)) continue
      moving = true
      const sx = o.vx - o.px, sy = o.vy - o.py, slip = Math.sqrt(sx * sx + sy * sy)
      if (slip > 3.5 * SLIDE * STEP) {
        const k = (SLIDE * STEP) / slip
        o.vx -= sx * k; o.vy -= sy * k; o.px += 2.5 * sx * k; o.py += 2.5 * sy * k
      } else {
        o.vx = (5 * o.vx + 2 * o.px) / 7; o.vy = (5 * o.vy + 2 * o.py) / 7
        const v = Math.sqrt(o.vx * o.vx + o.vy * o.vy), next = v - ROLL * STEP
        if (next <= 0) { o.vx = o.vy = o.px = o.py = o.q = 0; continue }
        o.vx = (o.vx * next) / v; o.vy = (o.vy * next) / v
        o.px = o.vx; o.py = o.vy
      }
      const dq = SPIN_DECAY * STEP
      o.q = o.q > dq ? o.q - dq : o.q < -dq ? o.q + dq : 0
      o.x += o.vx * STEP; o.y += o.vy * STEP
      if (o.x < HX - R && o.x > R - HX && o.y < HY - R && o.y > R - HY) continue

      // 포켓. 혹시 벽을 넘어가면 가장 가까운 포켓에 빠진 것으로 본다
      let hole = -1, bd = 1e9
      const out = o.x > HX + 0.9 || o.x < -HX - 0.9 || o.y > HY + 0.9 || o.y < -HY - 0.9
      for (let k = 0; k < 6; k++) {
        const dx = o.x - POCKETS[k][0], dy = o.y - POCKETS[k][1], d2 = dx * dx + dy * dy
        if ((out || d2 < POCKETS[k][2] * POCKETS[k][2]) && d2 < bd) { bd = d2; hole = k }
      }
      if (hole >= 0) {
        o.on = false; potted.push(i)
        events.push({ t: n * STEP, type: 'pocket', i, hole, x: o.x, y: o.y, vx: o.vx, vy: o.vy })
        o.vx = o.vy = o.px = o.py = o.q = 0
        continue
      }
      for (let k = 0; k < SEGS.length; k++) {
        const [ax, ay, bx, by, e] = SEGS[k], ex = bx - ax, ey = by - ay
        let u = ((o.x - ax) * ex + (o.y - ay) * ey) / (ex * ex + ey * ey)
        u = u < 0 ? 0 : u > 1 ? 1 : u
        const dx = o.x - ax - ex * u, dy = o.y - ay - ey * u, d2 = dx * dx + dy * dy
        if (d2 >= R * R || d2 === 0) continue
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d
        o.x += nx * (R - d); o.y += ny * (R - d)
        const vn = o.vx * nx + o.vy * ny
        if (vn >= 0) continue
        o.vx -= (1 + e) * vn * nx; o.vy -= (1 + e) * vn * ny
        // 쿠션을 향하던 회전은 대부분 죽고, 옆회전은 튀는 각도를 바꾼다
        const pn = o.px * nx + o.py * ny
        o.px -= 0.85 * pn * nx; o.py -= 0.85 * pn * ny
        const tx = ny, ty = -nx, slide = o.vx * tx + o.vy * ty + o.q, cap = -RAIL_MU * (1 + e) * vn
        let j = (-2 / 7) * slide
        j = j > cap ? cap : j < -cap ? -cap : j
        o.vx += j * tx; o.vy += j * ty; o.q += 2.5 * j
        if (first) rail = true
        if (-vn > 0.5) events.push({ t: n * STEP, type: 'rail', v: -vn, x: o.x, y: o.y })
      }
    }
    if (!moving) break
    for (let i = 0; i < s.length; i++) {
      const a = s[i]
      if (!a.on) continue
      for (let j = i + 1; j < s.length; j++) {
        const b = s[j]
        if (!b.on) continue
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy
        if (d2 >= 4 * R * R || d2 === 0) continue
        const wx = b.vx - a.vx, wy = b.vy - a.vy, dot = dx * wx + dy * wy
        if (dot < 0) {
          // 겹치기 직전, 딱 닿은 순간으로 되감아 정확한 각도로 부딪힌다
          const w2 = wx * wx + wy * wy
          let back = (dot + Math.sqrt(dot * dot + w2 * (4 * R * R - d2))) / w2
          back = back > STEP ? STEP : back < 0 ? 0 : back
          a.x -= a.vx * back; a.y -= a.vy * back; b.x -= b.vx * back; b.y -= b.vy * back
          dx = b.x - a.x; dy = b.y - a.y
          const d = Math.sqrt(dx * dx + dy * dy), nx = dx / d, ny = dy / d
          const rel = -(wx * nx + wy * ny)
          if (rel > 0) {
            const k = (rel * (1 + BALL_E)) / 2
            a.vx -= k * nx; a.vy -= k * ny; b.vx += k * nx; b.vy += k * ny
            if (i === 0 && !first) first = j
            if (rel > 0.3) events.push({ t: n * STEP, type: 'ball', v: rel, x: a.x + nx * R, y: a.y + ny * R })
          }
          a.x += a.vx * back; a.y += a.vy * back; b.x += b.vx * back; b.y += b.vy * back
          dx = b.x - a.x; dy = b.y - a.y; d2 = dx * dx + dy * dy
        }
        if (d2 < 4 * R * R && d2 > 0) {
          const d = Math.sqrt(d2), push = (2 * R - d) / 2 / d
          a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push
        }
      }
    }
    if (record && n % EVERY === EVERY - 1) snap()
  }
  if (record) snap()
  const r4 = (v) => Math.round(v * 1e4) / 1e4
  return { balls: s.map((o) => ({ x: r4(o.x), y: r4(o.y), on: o.on })), first, rail, potted, dur: n * STEP, frames, events }
}

// ---------- 한 번 친 내용: "dx,dy,힘,좌우당점,상하당점[,흰공x,흰공y]" ----------
export function encode({ dx, dy, p, side = 0, top = 0, x, y }) {
  const d = Math.sqrt(dx * dx + dy * dy)
  const v = [(dx / d) * 1e5, (dy / d) * 1e5, p, side, top]
  if (x !== undefined) v.push(x * 1000, y * 1000)
  return v.map((n) => Math.round(n) || 0).join(',')
}
export function decode(m) {
  if (typeof m !== 'string' || !/^-?\d{1,6},-?\d{1,6},\d{1,4},-?\d{1,2},-?\d{1,2}(,-?\d{1,5},-?\d{1,4})?$/.test(m)) return null
  const [dx, dy, p, side, top, x, y] = m.split(',').map(Number), d2 = dx * dx + dy * dy
  if (d2 < 0.99e10 || d2 > 1.01e10 || p < 15 || p > 1000 || side * side + top * top > (MAX_SPIN + 1) ** 2) return null
  return x === undefined ? { dx, dy, p, side, top } : { dx, dy, p, side, top, x: x / 1000, y: y / 1000 }
}
/** 흰 공을 여기 놓아도 되나 */
export function canPlace(balls, hand, x, y) {
  if (!(x <= HX - R && x >= R - HX && y <= HY - R && y >= R - HY)) return false
  if (hand === 'head' && x > HEAD) return false
  return balls.every((o, i) => !i || !o.on || (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) >= 4 * R * R)
}

// ---------- 룰 ----------
export const groupOf = (n) => (n === 0 || n === 8 ? null : n < 8 ? 'solid' : 'stripe')
/** 지금 차례인 사람이 먼저 맞혀야 하는 공들 */
export function targets(st, rule) {
  const on = st.balls.flatMap((o, i) => (i && o.on ? [i] : []))
  if (rule === 'nine') return on.slice(0, 1)
  if (st.breaking) return on
  const g = st.groups[st.turn]
  if (!g) return on.filter((n) => n !== 8)
  const mine = on.filter((n) => groupOf(n) === g)
  return mine.length ? mine : [8]
}
function respot(balls, n) {
  const free = (x) => balls.every((o, i) => i === n || !o.on || (o.x - x) * (o.x - x) + o.y * o.y >= 4 * R * R)
  let x = FOOT
  for (let k = 0; k < 400; k++) {
    // 자리가 차 있으면 뒤쪽으로, 뒤도 다 차 있으면 앞쪽으로
    x = k < 235 ? FOOT + k * 0.02 : FOOT - (k - 234) * 0.05
    if (free(x)) break
  }
  balls[n] = { x: Math.round(x * 1e4) / 1e4, y: 0, on: true }
}
function judge(st, shot, rule) {
  const r = simulate(st.balls, shot), want = targets(st, rule), other = 3 - st.turn, balls = r.balls
  const foul = r.potted.includes(0) ? 'scratch' : !r.first ? 'miss' : !want.includes(r.first) ? 'wrong' : !r.rail && !r.potted.length ? 'norail' : null
  const good = r.potted.filter((n) => n)
  const groups = { ...st.groups }
  let winner = 0, why = null, keep = false
  if (rule === 'nine') {
    if (good.includes(9)) {
      if (foul) respot(balls, 9)
      else { winner = st.turn; why = 'nine' }
    }
    keep = !foul && good.length > 0
  } else {
    if (good.includes(8)) {
      if (st.breaking) respot(balls, 8)
      else if (!foul && want[0] === 8) { winner = st.turn; why = 'eight' }
      else { winner = other; why = 'eightBad' }
    }
    const nums = good.filter((n) => n !== 8)
    if (!st.breaking && !foul && !groups[1] && nums.length) {
      groups[st.turn] = groupOf(nums[0]); groups[other] = groups[st.turn] === 'solid' ? 'stripe' : 'solid'
    }
    keep = !foul && (st.breaking ? good.length > 0 : nums.some((n) => groupOf(n) === groups[st.turn]))
  }
  const decided = !st.groups[1] && !!groups[1]
  return { balls, groups, turn: keep ? st.turn : other, hand: foul ? 'any' : null, breaking: false, winner, why, draw: false, foul, decided, dur: r.dur }
}

const cache = new Map()
/** 처음부터 검증하며 재생. 불법이면 null. 선공이 1, 후공이 2. */
export function replay(moves, rule) {
  if (!Array.isArray(moves) || moves.length > MAX_SHOTS) return null
  const key = rule + '|' + moves.join(' ')
  if (cache.has(key)) return cache.get(key)
  let out
  if (!moves.length) out = { balls: rack(rule), groups: { 1: null, 2: null }, turn: 1, hand: 'head', breaking: true, winner: 0, why: null, draw: false, foul: null, decided: false, dur: 0 }
  else {
    const prev = replay(moves.slice(0, -1), rule), shot = decode(moves.at(-1))
    if (!prev || prev.winner || prev.draw || !shot || !!prev.hand !== (shot.x !== undefined)) return null
    if (prev.hand && !canPlace(prev.balls, prev.hand, shot.x, shot.y)) return null
    out = judge(prev, shot, rule)
    out.draw = !out.winner && moves.length === MAX_SHOTS
  }
  cache.set(key, out)
  if (cache.size > 700) cache.delete(cache.keys().next().value)
  return out
}
