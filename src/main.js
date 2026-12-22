import { RULES, MAX_SPIN, replay, simulate, decode, encode, targets, groupOf } from './rules.js'
import { Room, Lobby, TURN_MS, cleanName } from './match.js'
import { Net, rand, ticker } from './net.js'
import { Scene, colorOf } from './scene.js'
import { demoShot } from './demo.js'

const $ = (id) => document.getElementById(id)
const store = (s) => ({
  get: (k) => { try { return JSON.parse(s.getItem('pool:' + k)) } catch { return null } },
  set: (k, v) => { try { v == null ? s.removeItem('pool:' + k) : s.setItem('pool:' + k, JSON.stringify(v)) } catch {} },
})
const local = store(localStorage), session = store(sessionStorage)

let me = rand(12)
let room = null, roomTopic = null, roomKind = null // 'quick' | 'invite'
let solo = null // 한 화면 대국 { rule, moves }
let demo = []
let dismissed = null, matchedAt = 0
let sound = local.get('sound') ?? true

// ---------- 소리 ----------
let ac
addEventListener('pointerdown', () => { ac ??= new AudioContext(); ac.resume() })
function clack(type, v) {
  if (!sound || !ac || document.body.dataset.screen !== 'game') return
  const t = ac.currentTime, loud = Math.min(1, 0.12 + v * 1.6)
  const set = type === 'pocket' ? [[170, 0.16, 0.45], [95, 0.3, 0.4], [620, 0.05, 0.15]] : type === 'rail' ? [[130, 0.1, 0.35]]
    : type === 'cue' ? [[900, 0.03, 0.35], [320, 0.07, 0.3]] : [[2600, 0.03, 0.4], [1500, 0.05, 0.35]]
  for (const [f, d, g0] of set) {
    const o = ac.createOscillator(), g = ac.createGain()
    o.type = 'triangle'; o.frequency.setValueAtTime(f * (0.95 + Math.random() * 0.1), t)
    g.gain.setValueAtTime(g0 * loud, t); g.gain.exponentialRampToValueAtTime(0.001, t + d)
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d)
  }
}

// ---------- 장면 ----------
const scene = new Scene($('stage'), {
  onAim: () => { sendAim(); status() },
  onHit: clack,
  onSettle: () => { if (document.body.dataset.screen === 'game') { render(); announce() } },
})
if (import.meta.env.DEV) window.__scene = scene

function show(screen) {
  document.body.dataset.screen = screen
  scene.setIdle(screen !== 'game')
  if (screen !== 'game') scene.setTurn(null)
  layout()
  scene.setView(scene.view, screen !== 'game')
}
function layout() {
  const s = document.body.dataset.screen, narrow = innerWidth < 760
  if (s === 'game') scene.setInset(narrow ? { left: 4, right: 66, top: 126, bottom: 76 } : { left: 50, right: 110, top: innerHeight < 480 ? 56 : 92, bottom: innerHeight < 480 ? 46 : 74 })
  else if (narrow) scene.setInset({ left: 0, right: 0, top: 0, bottom: Math.min($(s).offsetHeight - 60, innerHeight * 0.66) })
  else scene.setInset({ left: 400, right: 0, top: 0, bottom: 0 })
}
addEventListener('resize', layout)

let toastT
function toast(text) {
  $('toast').textContent = text
  $('toast').classList.add('show')
  clearTimeout(toastT)
  toastT = setTimeout(() => $('toast').classList.remove('show'), 2600)
}

// ---------- 현재 대국 ----------
function game() {
  if (room?.g) return { id: 'r' + room.g, rule: room.rule, moves: room.moves, result: room.result, canPlay: room.myTurn }
  if (solo) {
    const r = replay(solo.moves, solo.rule)
    const result = r.winner ? { winner: r.winner, type: r.why } : r.draw ? { winner: 0, type: 'draw' } : null
    return { id: 's' + solo.n, rule: solo.rule, moves: solo.moves, result, canPlay: !result }
  }
  return null
}
function shoot(s) {
  const g = game()
  if (!g?.canPlay || scene.mode !== 'me') return
  const move = encode(scene.shot(Math.max(15, Math.round(1000 * s ** 1.5)))) // 약한 힘을 세밀하게
  if (!replay([...g.moves, move], g.rule)) return
  if (solo) { solo.moves = [...solo.moves, move]; render() } else room.play(move)
}
let aimAt = 0, aimT
function sendAim() {
  if (!room?.myTurn || scene.mode !== 'me') return
  clearTimeout(aimT)
  const wait = 200 - (Date.now() - aimAt)
  if (wait > 0) { aimT = setTimeout(sendAim, wait); return }
  aimAt = Date.now()
  const c = scene.balls[0]
  room.aim([scene.angle * 1000, c.x * 1000, c.y * 1000, scene.power * 100].map(Math.round))
}

// ---------- 그리기 ----------
let drawn = {}
function render() {
  const g = game()
  if (!g) return
  if (document.body.dataset.screen !== 'game') show('game')
  show3d(g.id, g.moves, g.rule)
  turn(g)
  $('resign').hidden = !!solo || !!g.result
  plates(g); status(); over(g)
}
/** 공이 다 멈췄으면 조준을 시작한다 */
let turnKey = null
function turn(g) {
  const mode = g.result || scene.busy ? null : g.canPlay ? 'me' : 'peer', key = `${g.id}|${g.moves.length}|${mode}`
  $('tools').classList.toggle('off', mode !== 'me')
  if (key === turnKey) return
  turnKey = key
  const st = replay(g.moves, g.rule)
  scene.setTurn(mode, { hand: st.hand, targets: targets(st, g.rule) })
  setPower(0); setSpin(0, 0)
}

/** 새로 친 한 번이면 굴러가는 걸 보여 주고, 아니면 그대로 놓는다 */
function show3d(id, moves, rule) {
  const key = id + '|' + moves.join(' ')
  if (key === drawn.key) return
  const prev = drawn, next = replay(moves, rule).balls
  drawn = { key, id, n: moves.length }
  if (prev.id === id && moves.length === prev.n + 1 && key.startsWith(prev.key)) {
    const shot = decode(moves.at(-1))
    if (!scene.mode) scene.power = Math.max(scene.power, shot.p / 1000)
    scene.run(simulate(replay(moves.slice(0, -1), rule).balls, shot, true), shot, next)
  } else scene.place0(next)
}
/** 화면에 보이는 시점의 판. 구르는 동안은 치기 전 상태 */
const shown = (g) => replay(scene.busy ? g.moves.slice(0, -1) : g.moves, g.rule)

const FOULS = { scratch: '흰 공이 빠졌어요', miss: '아무 공도 못 맞혔어요', wrong: '다른 공을 먼저 맞혔어요', norail: '맞힌 뒤 쿠션에 닿은 공이 없어요' }
const GROUP = { solid: '색공', stripe: '줄무늬' }
/** 방금 샷에서 알려 줄 일 */
function announce() {
  const g = game(), st = replay(g.moves, g.rule)
  if (g.result || !g.moves.length) return
  if (st.foul) toast(`파울: ${FOULS[st.foul]}`)
  else if (st.decided) {
    const c = room ? room.myColor : st.turn
    toast(`${room ? '나는' : '치는 사람은'} ${GROUP[st.groups[c]]}이에요`.replace('줄무늬이에요', '줄무늬예요'))
  }
}

function plates(g) {
  const st = shown(g), turn = g.result || scene.busy ? 0 : st.turn
  const rows = room
    ? [{ c: room.myColor, name: room.name, tag: '나' }, { c: 3 - room.myColor, name: room.peer.name, bad: room.gone ? '나갔어요' : room.connected ? '' : '연결이 끊겼어요' }]
    : [{ c: 1, name: '선공' }, { c: 2, name: '후공' }]
  rows.forEach((r, i) => {
    const el = $('p' + (i + 1)), on = turn === r.c
    el.classList.toggle('on', on || (!!g.result && !scene.busy && g.result.winner === r.c))
    el.querySelector('b').textContent = r.name
    const lf = el.querySelector('.left'), group = st.groups[r.c]
    // 에잇볼은 내가 넣어야 할 공, 나인볼은 남은 공을 첫 줄에만
    const list = g.rule === 'nine' ? (i ? [] : [1, 2, 3, 4, 5, 6, 7, 8, 9]) : group ? [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].filter((n) => groupOf(n) === group).concat(8) : []
    const k = list.map((n) => n + (scene.balls[n]?.on ? '' : 'x')).join()
    if (lf.dataset.k !== k) {
      lf.dataset.k = k
      if (list.length) { lf.setAttribute('role', 'img'); lf.setAttribute('aria-label', `남은 공 ${list.filter((n) => scene.balls[n]?.on).join(', ')}`) }
      lf.replaceChildren(...list.map((n) => {
        const e = Object.assign(document.createElement('i'), { className: !scene.balls[n]?.on ? 'out' : n > 8 ? 'stripe' : '' })
        e.style.setProperty('--c', colorOf(n))
        return e
      }))
    }
    const sm = el.querySelector('small')
    sm.textContent = r.bad || (room ? [r.tag, group ? GROUP[group] : r.c === 1 ? '선공' : '후공'].filter(Boolean).join(' · ') : group ? GROUP[group] : '')
    sm.classList.toggle('bad', !!r.bad)
    const left = on && room ? room.left : null
    el.querySelector('time').textContent = left == null ? '' : Math.ceil(left / 1000)
    el.querySelector('.bar').style.transform = `scaleX(${left == null ? (on ? 1 : 0) : left / TURN_MS})`
    el.classList.toggle('hurry', left != null && left <= 10000)
  })
}

function status() {
  const g = game()
  if (!g) return
  let t = ''
  if (!g.result && !scene.busy) {
    const st = replay(g.moves, g.rule), want = targets(st, g.rule)
    const goal = g.rule === 'nine' || want[0] === 8 ? `${want[0]}번을 노리세요` : st.breaking ? '' : st.groups[st.turn] ? `${GROUP[st.groups[st.turn]]}를 노리세요`.replace('색공를', '색공을') : '색공과 줄무늬 중 먼저 넣는 쪽이 내 공'
    const who = room ? '' : st.turn === 1 ? '선공: ' : '후공: '
    if (scene.power > 0 && g.canPlay) t = `힘 ${Math.round(scene.power * 100)}%`
    else if (!g.canPlay) t = '상대가 조준 중이에요'
    else if (st.breaking) t = who + '흰 공을 옮기고 브레이크하세요'
    else t = who + (st.hand ? '흰 공을 끌어서 놓고, ' : '') + goal
  }
  $('status').textContent = t
}

const WHY = { eight: '8번을 넣었어요', nine: '9번을 넣었어요', eightBad: '상대가 8번을 잘못 넣었어요', draw: '너무 길어져서 비긴 걸로 했어요' }
let overT, overKey = null
function over(g) {
  const key = g.result && !scene.busy ? `${g.id}:${g.moves.length}` : null
  if (!key) { overKey = dismissed = null; clearTimeout(overT); $('over').hidden = true; return }
  if (room) {
    const won = g.result.winner === room.myColor
    $('overTitle').textContent = !g.result.winner ? '비겼어요' : won ? '이겼어요' : '졌어요'
    const reason = {
      ...WHY, eightBad: won ? '상대가 8번을 잘못 넣었어요' : '8번을 잘못 넣었어요', draw: '너무 길어져서 비긴 걸로 했어요',
      resign: won ? '상대가 기권했어요' : '기권했어요',
      time: won ? '상대의 시간이 다 됐어요' : '시간이 다 됐어요',
      left: '상대가 나갔어요',
    }[g.result.type]
    $('overText').textContent = room.gone ? (g.result.type === 'left' ? reason : reason + '. 상대는 나갔어요') : room.peerAgain && !room.again ? '상대가 한 판 더 하자고 해요' : reason
    $('again').textContent = room.gone ? '새 상대 찾기' : room.again ? '상대를 기다리는 중' : '한 판 더'
    $('again').disabled = room.again && !room.gone
  } else {
    $('overTitle').textContent = !g.result.winner ? '비겼어요' : g.result.winner === 1 ? '선공이 이겼어요' : '후공이 이겼어요'
    $('overText').textContent = WHY[g.result.type]
    $('again').textContent = '한 판 더'; $('again').disabled = false
  }
  if (room?.peerAgain && !room.again) dismissed = null
  if (key !== overKey) {
    overKey = key; clearTimeout(overT)
    overT = setTimeout(() => { $('over').hidden = false }, g.moves.length ? 700 : 300)
  } else if (dismissed === key) $('over').hidden = true
  else if (room?.peerAgain) $('over').hidden = false
}

// ---------- 온라인 ----------
let online = false
const net = new Net((ok) => { online = ok; if (ok) room?.broadcast() })
const lobby = new Lobby({
  id: me,
  send: (rule, m) => net.pub('lobby/' + rule, m),
  newRoom: () => rand(12),
  onCount: () => {
    for (const el of document.querySelectorAll('[data-wait]')) {
      const n = lobby.count(el.dataset.wait)
      el.textContent = n ? `${n}명 기다리는 중` : ''
    }
  },
  onMatch: (m) => { matchedAt = Date.now(); enter({ ...m, code: m.room, kind: 'quick' }) },
})
for (const r of Object.keys(RULES)) net.sub('lobby/' + r, (m) => lobby.receive(r, m))

function enter({ code, host, rule, expect = null, kind, saved }) {
  roomKind = kind
  roomTopic = 'room/' + code
  // Room 생성자가 바로 send를 부르므로 구독을 먼저 건다
  net.sub(roomTopic, (m) => room?.receive(m))
  const topic = roomTopic
  room = new Room({ id: me, name: nick(), host, rule, expect, saved, isOnline: () => online, send: (m) => net.pub(topic, m), onChange: onRoom, onAim: (a) => scene.setPeer(a) })
  onRoom()
}
function onRoom() {
  if (!room) return
  if (room.full) { quit(); return toast('이미 두 사람이 하고 있는 방이에요') }
  session.set('room', { id: me, code: roomTopic.slice(5), kind: roomKind, state: room.snapshot() })
  if (room.g) render()
  else if (room.gone) { quit(); toast('상대가 나갔어요') }
}
function dropRoom() {
  if (!room) return
  room.leave()
  net.unsub(roomTopic)
  room = null
  session.set('room', null)
}
function quit() {
  lobby.stop(); dropRoom()
  solo = null; drawn = {}; turnKey = null; overKey = dismissed = null; matchedAt = 0
  clearTimeout(overT); $('over').hidden = true
  newDemo()
  show('home')
}

function seek(rule) {
  waiting('상대를 찾고 있어요', `${RULES[rule].name}로 기다리는 중이에요. 누가 들어오면 바로 시작돼요.`)
  lobby.seek(rule)
}
function waiting(title, text, link) {
  $('waitTitle').textContent = title
  $('waitText').textContent = text
  $('linkBox').hidden = !link
  $('link').value = link ?? ''
  show('wait')
}
const linkFor = (code) => `${location.origin}${location.pathname}?room=${code}`
function hostInvite(code, rule, saved) {
  waiting('친구를 불러오세요', `이 링크를 열면 바로 ${RULES[rule].name}로 시작돼요.`, linkFor(code))
  enter({ code, host: true, rule, kind: 'invite', saved })
}

// ---------- 버튼 ----------
const rule = () => document.querySelector('[name=rule]:checked').value
const nick = () => cleanName($('nick').value)
$('nick').value = local.get('nick') ?? '손님' + (100 + Math.floor(Math.random() * 900))
local.set('nick', $('nick').value)
$('nick').onchange = () => { $('nick').value = nick(); local.set('nick', nick()) }
const savedRule = local.get('rule')
if (Object.hasOwn(RULES, savedRule ?? '')) document.querySelector(`[value=${savedRule}]`).checked = true
document.querySelectorAll('[name=rule]').forEach((r) => { r.onchange = () => { local.set('rule', rule()); if (document.body.dataset.screen === 'home') newDemo() } })

$('quick').onclick = () => seek(rule())
$('invite').onclick = () => hostInvite(rand(8), rule())
$('local').onclick = () => { solo = { rule: rule(), moves: [], n: 1 }; render() }
$('cancel').onclick = quit
$('copy').onclick = async () => {
  const url = $('link').value
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { return await navigator.share({ title: '포켓볼 한 판 칠래?', url }) } catch (e) { if (e.name === 'AbortError') return }
  }
  try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요') } catch { $('link').select(); toast('링크를 길게 눌러 복사해 주세요') }
}
const viewLabel = () => { $('view').textContent = { angle: '위에서 보기', top: '큐 뒤에서 보기', cue: '비스듬히 보기' }[scene.view] }
$('view').onclick = () => { scene.nextView(); viewLabel() }

// 힘: 아래로 당겼다가 놓으면 친다
function setPower(s) {
  scene.power = s
  $('power').querySelector('.fill').style.transform = `scaleY(${s})`
  $('power').querySelector('.grip').style.top = `calc(${s} * (100% - 34px))`
  $('power').querySelector('span').hidden = s > 0
  $('power').setAttribute('aria-valuenow', Math.round(s * 100))
}
{
  const el = $('power')
  let from = null
  el.onpointerdown = (e) => { if (scene.mode === 'me' && !scene.drag && from === null) { from = e.clientY; el.setPointerCapture(e.pointerId) } }
  el.onpointermove = (e) => {
    if (from === null || scene.mode !== 'me') return
    setPower(Math.max(0, Math.min(1, (e.clientY - from) / (el.clientHeight - 34))))
    scene.onAim()
  }
  el.onpointerup = () => {
    if (from === null) return
    from = null
    const s = scene.power
    if (s >= 0.04) shoot(s) // 끝까지 되돌리면 취소
    setBar0()
  }
  el.onpointercancel = () => { from = null; setBar0() }
  const setBar0 = () => { const keep = scene.power; setPower(0); if (scene.busy) scene.power = keep; status() }
}
// 당점
function setSpin(side, top) {
  scene.spin = [side, top]
  $('spin').firstElementChild.style.transform = `translate(${side * 0.36}px, ${-top * 0.36}px)`
}
$('spin').onpointerdown = $('spin').onpointermove = (e) => {
  if (scene.mode !== 'me' || (e.type === 'pointermove' && !e.buttons)) return
  $('spin').setPointerCapture(e.pointerId)
  const r = $('spin').getBoundingClientRect()
  let x = ((e.clientX - r.left) / r.width - 0.5) * 160, y = (0.5 - (e.clientY - r.top) / r.height) * 160
  const d = Math.hypot(x, y), k = d < 7 ? 0 : Math.min(1, MAX_SPIN / d) // 가운데 근처는 정중앙으로
  setSpin(Math.round(x * k), Math.round(y * k))
}
// 키보드: 좌우로 조준, 상하로 힘, 스페이스로 치기
addEventListener('keydown', (e) => {
  if (scene.mode !== 'me' || document.body.dataset.screen !== 'game' || e.target.closest?.('button, input')) return
  const step = e.shiftKey ? 0.03 : 0.002
  if (e.key === 'ArrowLeft') scene.turnAim(-step)
  else if (e.key === 'ArrowRight') scene.turnAim(step)
  else if (e.key === 'ArrowDown') { setPower(Math.min(1, scene.power + 0.02)); scene.onAim() }
  else if (e.key === 'ArrowUp') { setPower(Math.max(0, scene.power - 0.02)); scene.onAim() }
  else if (e.key === ' ' && scene.power >= 0.04 && !e.repeat) { const s = scene.power; shoot(s); setPower(0); scene.power = s; status() }
  else return
  e.preventDefault()
})
const soundLabel = () => { $('sound').textContent = sound ? '소리 끄기' : '소리 켜기' }
$('sound').onclick = () => { sound = !sound; local.set('sound', sound); soundLabel() }
soundLabel()

// 기권과 대국 중 나가기는 한 번 더 눌러야 실행
function confirmTwice(btn, label, need, run) {
  let t = 0
  btn.onclick = () => {
    if (!need() || t) { clearTimeout(t); t = 0; btn.textContent = label; return run() }
    btn.textContent = '정말요?'
    t = setTimeout(() => { t = 0; btn.textContent = label }, 2500)
  }
}
confirmTwice($('resign'), '기권', () => true, () => room?.resign())
confirmTwice($('leave'), '나가기', () => room?.playing, quit)
$('again').onclick = () => {
  if (solo) { solo.moves = []; solo.n++; return render() }
  if (room.gone) { const r = room.rule; quit(); return seek(r) }
  room.rematch()
}
$('look').onclick = () => { dismissed = overKey; $('over').hidden = true }
$('home2').onclick = quit

// ---------- 시간 ----------
ticker(() => {
  lobby.tick()
  room?.tick()
  if (room?.g) { plates(game()); over(game()) }
  // 짝은 지어졌는데 상대가 사라졌으면 다시 찾는다
  if (room && !room.g && roomKind === 'quick' && Date.now() - matchedAt > 12000) { const r = room.rule; dropRoom(); seek(r) }
  if (document.body.dataset.screen === 'wait' && !online && performance.now() > 12000) $('waitText').textContent = '서버에 연결하는 중이에요. 인터넷 연결을 확인해 주세요.'
})
let rest = 0, demoN = 0, demoRule = 'eight'
function newDemo() { demo = []; demoN++; demoRule = rule(); rest = 0; show3d('d' + demoN, demo, demoRule) }
setInterval(() => {
  if (document.body.dataset.screen === 'game' || document.hidden || scene.busy) return
  const r = replay(demo, demoRule)
  if (r.winner || r.draw) { if (++rest > 2) newDemo(); return }
  demo = [...demo, demoShot(demo, demoRule)]
  show3d('d' + demoN, demo, demoRule)
}, 1200)
newDemo()

// ---------- 시작 ----------
const code = new URLSearchParams(location.search).get('room')
const saved = session.get('room')
if (code) history.replaceState(null, '', location.pathname)
if (code && /^[a-z0-9]{4,20}$/.test(code) && saved?.code !== code) {
  waiting('친구 방에 들어가는 중', '방을 만든 친구가 접속해 있으면 바로 시작돼요.')
  enter({ code, host: false, rule: 'eight', kind: 'invite' })
} else if (saved?.state) {
  me = lobby.id = saved.id
  matchedAt = Date.now()
  const { host, rule: r, expect } = saved.state
  if (host && saved.kind === 'invite' && !saved.state.g) hostInvite(saved.code, r, saved.state)
  else {
    if (!saved.state.g) waiting('상대와 연결하는 중', '잠시만 기다려 주세요.')
    enter({ code: saved.code, host, rule: r, expect, kind: saved.kind, saved: saved.state })
  }
} else show('home')
