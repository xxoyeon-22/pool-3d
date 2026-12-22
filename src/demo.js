// 첫 화면 시범 경기용: 넣기 쉬운 공과 포켓을 골라 조금 흔들린 각도로 친다
import { HX, HY, R, HEAD, POCKETS, canPlace, encode, replay, targets } from './rules.js'

/** a에서 b로 공이 지나갈 때 다른 공에 걸리지 않나 */
function clear(balls, ax, ay, bx, by, skip) {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey
  return balls.every((o, i) => {
    if (!o.on || skip.includes(i)) return true
    const u = Math.max(0, Math.min(1, ((o.x - ax) * ex + (o.y - ay) * ey) / l2))
    return Math.hypot(o.x - ax - ex * u, o.y - ay - ey * u) > 2 * R
  })
}
/** 놓을 수 있는 자리: 원하는 곳에서 가까운 순서로 찾는다 */
export function freeSpot(balls, hand, x = HEAD - 1.5, y = 0) {
  for (let r = 0; r < 12; r += 0.2) for (let k = 0; k < 16; k++) {
    const px = x + Math.cos(k * Math.PI / 8) * r, py = y + Math.sin(k * Math.PI / 8) * r
    if (canPlace(balls, hand, px, py)) return [px, py]
  }
  return [HEAD - 1.5, 0]
}
export function demoShot(moves, rule, random = Math.random, wobble = 0.012) {
  const st = replay(moves, rule), { balls } = st
  const [x, y] = st.hand ? freeSpot(balls, st.hand, HEAD - 1.5, st.breaking ? (random() - 0.5) * 3 : 0) : [balls[0].x, balls[0].y]
  const at = st.hand ? { x, y } : {}
  const go = (a, p, top = 0) => encode({ dx: Math.cos(a), dy: Math.sin(a), p: Math.min(1000, p * 1000), top, ...at })
  if (st.breaking) return go(Math.atan2(balls[1].y - y, balls[1].x - x) + (random() - 0.5) * 0.01, 0.92 + random() * 0.08)
  let best = null
  for (const n of targets(st, rule)) {
    const b = balls[n]
    POCKETS.forEach(([hx, hy], k) => {
      const tx = hx * (hx ? 0.96 : 1), ty = hy * (hx ? 0.93 : 0.95), d = Math.hypot(tx - b.x, ty - b.y), nx = (tx - b.x) / d, ny = (ty - b.y) / d
      const gx = b.x - nx * 2 * R, gy = b.y - ny * 2 * R, c = Math.hypot(gx - x, gy - y) || 1e-6
      const cut = ((gx - x) * nx + (gy - y) * ny) / c
      if (cut < 0.25 || (!hx && Math.abs(ny) < 0.55) || Math.abs(gx) > HX - R || Math.abs(gy) > HY - R) return
      if (!clear(balls, x, y, gx, gy, [0, n]) || !clear(balls, b.x, b.y, tx, ty, [0, n])) return
      const score = cut * cut / (3 + d) / (3 + c)
      if (!best || score > best.score) best = { score, a: Math.atan2(gy - y, gx - x), p: Math.min(0.8, (0.13 + (c + d / cut) * 0.0095) / Math.sqrt(cut)), k }
    })
  }
  if (!best) {
    const list = targets(st, rule), open = list.filter((n) => clear(balls, x, y, balls[n].x, balls[n].y, [0, n])), n = (open.length ? open : list)[0]
    best = { a: Math.atan2(balls[n].y - y, balls[n].x - x) + (random() - 0.5) * 0.05, p: 0.35 }
  }
  return go(best.a + (random() - 0.5) * wobble, best.p, random() < 0.3 ? -25 : 0)
}
