import test from 'node:test'
import assert from 'node:assert/strict'
import { replay, simulate, encode, decode, targets, canPlace, POCKETS, HX, HY, R, RULES } from '../src/rules.js'
import { Room, Lobby, TURN_MS } from '../src/match.js'
import { demoShot } from '../src/demo.js'

const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647
const B = (...l) => l.map(([x, y]) => ({ x, y, on: true }))
const hit = (balls, dx, dy, p, side = 0, top = 0) => simulate(balls, decode(encode({ dx, dy, p, side, top })), true)
const BREAK = encode({ dx: 1, dy: 0.004, p: 1000, x: -6.5, y: 0 })

test('당점: 밀어치기는 따라가고 끌어치기는 돌아온다', () => {
  const x = (top) => hit(B([-3, 0], [0, 0]), 1, 0, 250, 0, top).balls[0].x
  assert.ok(x(40) > 0.5); assert.ok(x(-50) < -1.2); assert.ok(Math.abs(x(-22) + 0.56) < 1.2)
})
test('옆회전은 쿠션에서 그쪽으로 휜다', () => {
  const v = (side) => hit(B([5, 0]), 1, 0, 300, side).balls[0].y
  assert.ok(Math.abs(v(0)) < 0.01)
  // +x로 갈 때 오른쪽은 +y. 오른쪽 회전이면 튄 뒤 오른쪽 벽 방향으로
  assert.ok(v(40) * v(-40) < 0); assert.ok(Math.abs(v(40)) > 0.5)
  assert.ok(Math.abs(v(40) + v(-40)) < 0.01)
})
test('두께대로 맞는다: 45도 두께면 목적구는 45도로', () => {
  const k = Math.SQRT1_2 * 2 * R, r = hit(B([-4, -k], [0, 0]), 1, 0, 90)
  const b = r.balls[1]; assert.ok(Math.abs(Math.atan2(b.y, b.x) - Math.PI / 4) < 0.02)
})
test('여섯 포켓 모두 똑바로 치면 들어가고, 쿠션을 타고도 코너에 들어간다', () => {
  POCKETS.forEach(([x, y], k) => {
    const r = hit(B([x * 0.5, y * 0.4], [x * 0.7, y * (x ? 0.4 + 0.2 * 1.06 : 0.6)]), x ? x * 0.2 : 0, x ? y * 0.212 : y, 250, 0, -20)
    assert.deepEqual([r.potted, r.events.find((e) => e.type === 'pocket')?.hole], [[1], k])
  })
  assert.deepEqual(hit(B([0, HY - R - 0.01], [4, HY - R - 0.01]), 1, 0, 200, 0, -30).potted, [1])
})
test('불법 입력 거부', () => {
  assert.ok(replay([BREAK], 'eight'))
  for (const m of ['x', 5, '0,0,500,0,0,-6500,0', '100000,0,500,0,0', '100000,0,500,0,0,0,0', '100000,0,500,60,0,-6500,0', '100000,0,5,0,0,-6500,0', '100000,0,1001,0,0,-6500,0', '100000,0,500,0,0,-9900,0']) assert.equal(replay([m], 'eight'), null)
})
test('파울: 못 맞히면 상대가 원하는 곳에 놓는다', () => {
  const m = encode({ dx: -1, dy: 0, p: 100, x: -6.5, y: 0 }), s = replay([m], 'nine')
  assert.deepEqual([s.foul, s.turn, s.hand], ['miss', 2, 'any'])
  assert.equal(replay([m, encode({ dx: 1, dy: 0, p: 300 })], 'nine'), null)
  assert.ok(replay([m, encode({ dx: 1, dy: 0, p: 300, x: 2, y: 1 })], 'nine'))
})
test('시범 경기가 끝까지 가고 공은 겹치거나 벽에 박히지 않는다', (t) => {
  const rnd = rng(11)
  for (const rule of Object.keys(RULES)) {
    let len = 0, pots = 0, max = 0, first = 0, bad = 0; const why = {}, fouls = {}, N = 40
    for (let g = 0; g < N; g++) {
      const m = []; let s = replay(m, rule)
      while (!s.winner && !s.draw) {
        const prev = s, legal = targets(s, rule); assert.ok(legal.length)
        m.push(demoShot(m, rule, rnd)); s = replay(m, rule); assert.ok(s, m.at(-1))
        max = Math.max(max, s.dur); pots += s.turn === prev.turn; fouls[s.foul] = (fouls[s.foul] ?? 0) + 1
        const on = s.balls.filter((o) => o.on)
        on.forEach((a, i) => {
          if (Math.abs(a.x) > HX - R + 0.01 || Math.abs(a.y) > HY - R + 0.01) bad++ // 포켓 입구에 걸친 공
          assert.ok(Math.abs(a.x) < HX + 0.5 && Math.abs(a.y) < HY + 0.5)
          for (const b of on.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 2 * R - 0.02)
        })
      }
      len += m.length; why[s.why] = (why[s.why] ?? 0) + 1; first += s.winner === 1
    }
    t.diagnostic(`${rule}: 평균 ${(len / N).toFixed(1)}번, 이어치기 ${(pots / len * 100).toFixed(0)}%, 가장 긴 샷 ${max.toFixed(1)}초, 선공승 ${first}/${N}, 입구에 걸침 ${bad}, ${JSON.stringify(why)} ${JSON.stringify(fouls)}`)
    assert.ok(max < 25)
  }
})
test('에잇볼: 조 배정, 8번을 일찍 넣으면 패', () => {
  const rnd = rng(4); let seen = 0, early = 0
  for (let g = 0; g < 30; g++) {
    const m = []; let s = replay(m, 'eight')
    while (!s.winner && !s.draw) {
      const p = s, want = targets(p, 'eight'); m.push(demoShot(m, 'eight', rnd, 0.05)); s = replay(m, 'eight')
      if (s.decided) { seen++; assert.notEqual(s.groups[1], s.groups[2]); assert.equal(s.foul, null) }
      if (s.why === 'eight') { assert.deepEqual(want, [8]); assert.equal(s.winner, p.turn) }
      if (s.why === 'eightBad') { early++; assert.equal(s.winner, 3 - p.turn) }
    }
  }
  assert.ok(seen > 10); assert.ok(early > 0)
})

function pair({ drop = () => false, rule = 'eight' } = {}) {
  let t = 1e6; const q = [], rooms = {}
  const mk = (id, host, extra = {}) => (rooms[id] = new Room({ id, name: id, host, rule, now: () => t, random: () => 0, onChange() {}, send: (m) => { if (!drop(m)) q.push(JSON.stringify(m)) }, ...extra }))
  const flush = () => { while (q.length) { const m = JSON.parse(q.shift()); for (const r of Object.values(rooms)) r.receive(m) } }
  const step = (s) => { for (let i = 0; i < s; i++) { t += 1000; for (const r of Object.values(rooms)) r.tick(); flush() } }
  const a = mk('a', true), b = mk('b', false); step(3)
  return { a, b, mk, flush, step, rooms, q }
}
const same = (a, b) => { assert.deepEqual(a.moves, b.moves); assert.deepEqual(a.result, b.result); assert.equal(a.g, b.g) }

test('온라인 한 판(30% 유실)과 재대국', () => {
  const r1 = rng(9), rnd = rng(3)
  for (const rule of Object.keys(RULES)) {
    const { a, b, step } = pair({ drop: () => r1() < 0.3, rule }); step(15)
    while (!a.result || !b.result) {
      const p = a.myTurn ? a : b.myTurn ? b : null
      if (p) assert.ok(p.play(demoShot(p.moves, rule, rnd)))
      step(24)
    }
    same(a, b); a.rematch(); b.rematch(); step(20)
    assert.equal(b.g, 2); assert.equal(b.myColor, 1); same(a, b)
  }
})
test('상대가 연달아 친 것을 한꺼번에 받아도 맞춰진다', () => {
  let off = false; const rnd = rng(3), { a, b, step } = pair({ drop: () => off }); off = true
  while (a.myTurn || a.moves.length < 2) {
    if (!a.myTurn) return assert.fail('이어치기가 나오는 시드가 필요하다')
    a.play(demoShot(a.moves, 'eight', rnd))
  }
  off = false; step(5); assert.ok(a.moves.length >= 2); same(a, b); assert.ok(b.myTurn)
})
test('내 차례에 상대가 멋대로 친 것은 거부', () => {
  const { a, b, flush } = pair()
  assert.equal(b.play(BREAK), false)
  a.receive({ t: 'st', from: 'b', host: false, g: 1, moves: [BREAK] }); assert.equal(a.moves.length, 0)
  flush()
})
test('시간은 공이 멈춘 뒤부터, 시간 초과 패', () => {
  const { a, b, step, flush } = pair()
  a.play(encode({ dx: -1, dy: 0, p: 300, x: -6.5, y: 0 })); flush()
  assert.equal(b.left, TURN_MS); step(60); assert.equal(b.result, null)
  step(20); assert.deepEqual(a.result, { winner: 1, type: 'time' }); same(a, b)
})
test('조준 모습 전달과 이상한 값 거부', () => {
  const got = [], { b, a, flush } = pair(); b.onAim = (v) => got.push(v)
  a.aim([1, 2, 3, 0]); flush(); b.receive({ t: 'aim', from: 'a', g: 1, n: 0, a: ['x', 1, 1, 1] }); b.receive({ t: 'aim', from: 'zz', g: 1, n: 0, a: [1, 1, 1, 1] })
  assert.deepEqual(got, [[1, 2, 3, 0]])
})
test('기권·나가기·꽉 찬 방·로비', () => {
  const { a, b, mk, step, flush } = pair(); const c = mk('c', false); step(4)
  assert.ok(c.full); b.resign(); flush(); assert.equal(a.result.winner, 1); b.leave(); flush(); assert.ok(a.gone)
  let t = 0; const q = [], got = {}, L = {}
  for (const id of 'xy') { L[id] = new Lobby({ id, now: () => t, newRoom: () => 'room1', send: (r, m) => q.push([r, m]), onMatch: (i) => { got[id] = i } }); L[id].seek('nine') }
  for (let i = 0; i < 9; i++) { t += 1000; Object.values(L).forEach((l) => l.tick()); while (q.length) { const [r, m] = q.shift(); Object.values(L).forEach((l) => l.receive(r, m)) } }
  assert.equal(got.x.expect, 'y'); assert.equal(got.y.rule, 'nine')
})
