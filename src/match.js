// 화면과 무관한 온라인 대국 로직. send로 내보내고 receive/tick으로 받는다.
// 매번 전체 상태를 보내므로 메시지가 유실·중복돼도 다음 것으로 맞춰진다.
import { RULES, replay } from './rules.js'

export const TURN_MS = 60000
const GRACE_MS = 10000
const SETTLE_MS = 900 // 공이 멈춘 뒤 차례가 넘어가기까지
export const cleanName = (s) => String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 10) || '손님'

export class Room {
  constructor({ id, name, host, rule, expect = null, send, onChange, onAim = () => {}, isOnline = () => true, now = Date.now, random = Math.random, saved }) {
    Object.assign(this, { id, name, host, rule, expect, send, onChange, onAim, isOnline, now, random })
    this.heard = now() // 상대 소식을 마지막으로 실제로 들은 때
    this.absent = 0
    this.peer = null // { id, name }
    this.peerSeen = 0
    this.peerAgain = false
    this.gone = false
    this.full = false
    this.g = 0
    this.black = null
    this.moves = []
    this.end = null
    this.again = false
    this.turnStart = this.prevTurnStart = now()
    this.lastSent = 0
    if (saved) Object.assign(this, saved, { peerSeen: now() })
    this.broadcast()
  }
  snapshot() {
    const { host, rule, expect, peer, gone, g, black, moves, end, again, turnStart, prevTurnStart, heard } = this
    return { host, rule, expect, peer, gone, g, black, moves, end, again, turnStart, prevTurnStart, heard }
  }
  get playing() { return this.g > 0 && !this.result }
  get myColor() { return this.black === this.id ? 1 : 2 }
  get myTurn() { return this.playing && replay(this.moves, this.rule).turn === this.myColor }
  get connected() { return !this.gone && this.now() - this.peerSeen < 12000 }
  get left() { return Math.min(TURN_MS, Math.max(0, TURN_MS - (this.now() - this.turnStart))) }
  get result() {
    if (!this.g) return null
    if (this.end) return { winner: this.end.loser === this.black ? 2 : 1, type: this.end.type }
    const r = replay(this.moves, this.rule)
    if (r.winner) return { winner: r.winner, type: r.why }
    return r.draw ? { winner: 0, type: 'draw' } : null
  }

  broadcast() {
    this.lastSent = this.now()
    const { id, name, host, rule, g, black, moves, end, again } = this
    this.send({ t: 'st', from: id, name, host, rule, g, black, moves, end, again, guest: host ? this.peer?.id ?? null : null })
  }
  changed() { this.broadcast(); this.onChange() }

  newGame(g, black) {
    Object.assign(this, { g, black, moves: [], end: null, again: false, peerAgain: false })
    this.turnStart = this.prevTurnStart = this.now()
  }
  push(p) {
    this.moves = [...this.moves, p]
    this.prevTurnStart = this.turnStart
    // 공이 구르는 동안은 시간이 가지 않는다
    this.turnStart = this.now() + replay(this.moves, this.rule).dur * 1000 + SETTLE_MS
  }

  play(p) {
    if (!this.myTurn || !replay([...this.moves, p], this.rule)) return false
    this.push(p)
    this.changed()
    return true
  }
  /** 조준하는 모습을 상대에게 보여 준다. 유실돼도 괜찮다 */
  aim(a) { if (this.myTurn) this.send({ t: 'aim', from: this.id, g: this.g, n: this.moves.length, a }) }
  resign() {
    if (!this.playing) return
    this.end = { type: 'resign', loser: this.id }
    this.changed()
  }
  rematch() {
    if (!this.result || this.gone) return
    this.again = true
    this.maybeRestart()
    this.changed()
  }
  maybeRestart() {
    if (this.host && this.again && this.peerAgain) {
      this.newGame(this.g + 1, this.black === this.id ? this.peer.id : this.id)
      return true
    }
    return false
  }
  leave() { this.send({ t: 'bye', from: this.id }) }

  tick() {
    const n = this.now()
    if (this.playing) {
      const over = n - this.turnStart
      // 내 앱이 잠들었다 깨어난 직후에는 상대 수를 아직 못 받았을 수 있으니, 상대 소식을 막 들었거나 오래 끊긴 게 확실할 때만 시간승
      this.absent = this.isOnline() && !this.connected ? this.absent + 1 : 0
      if (this.myTurn && over >= TURN_MS) { this.end = { type: 'time', loser: this.id }; this.changed() }
      else if (!this.myTurn && over >= TURN_MS + GRACE_MS && (n - this.heard < 5000 || this.absent >= 45)) { this.end = { type: 'time', loser: this.peer.id }; this.changed() }
    }
    if (n - this.lastSent >= (this.g ? 3000 : 1500)) this.broadcast()
  }

  receive(m) {
    if (m.from === this.id || this.full) return
    if (this.expect && m.from !== this.expect) return
    if (m.t === 'bye') {
      if (m.from !== this.peer?.id) return
      this.gone = true
      if (this.playing) this.end = { type: 'left', loser: this.peer.id }
      return this.onChange()
    }
    if (m.t === 'aim') {
      if (this.playing && !this.myTurn && m.from === this.peer?.id && m.g === this.g && m.n === this.moves.length &&
        Array.isArray(m.a) && m.a.length === 4 && m.a.every(Number.isFinite)) this.onAim(m.a)
      return
    }
    if (m.t !== 'st' || !!m.host === this.host) return
    if (this.peer && m.from !== this.peer.id) {
      if (this.host) this.broadcast() // 세 번째 사람에게 방이 찼다고 알려 준다
      return
    }

    if (!this.host) {
      if (m.guest && m.guest !== this.id) { this.full = true; return this.onChange() }
      if (!Object.hasOwn(RULES, m.rule)) return
      this.rule = m.rule
    }
    const wasConnected = this.connected
    let reply = !this.peer, changed = !this.peer || !wasConnected
    this.peer = { id: m.from, name: cleanName(m.name) }
    this.peerSeen = this.heard = this.now()

    if (this.host && !this.g) {
      this.newGame(1, this.random() < 0.5 ? this.id : this.peer.id)
      reply = changed = true
    }
    if (!this.host && m.guest === this.id && Number.isInteger(m.g) && m.g > this.g && (m.black === this.id || m.black === this.peer.id)) {
      this.newGame(m.g, m.black)
      reply = changed = true
    }
    if (m.g === this.g && this.g) {
      if (this.playing && this.mergeMoves(m.moves)) changed = true
      if (!this.end && m.end && this.acceptEnd(m)) changed = true
      const pa = !!m.again && !!this.result
      if (pa !== this.peerAgain) { this.peerAgain = pa; changed = true }
      if (this.maybeRestart()) reply = changed = true
    } else if (this.host && m.g < this.g) reply = this.now() - this.lastSent > 300
    if (reply) this.broadcast()
    if (changed) this.onChange()
  }
  mergeMoves(theirs) {
    // 내 수순 뒤에 상대가 자기 차례에 친 것만 받아들인다. 넣으면 이어서 치므로 한 번에 여러 개가 올 수 있다
    if (this.myTurn || !Array.isArray(theirs) || theirs.length <= this.moves.length) return false
    if (!this.moves.every((p, i) => p === theirs[i]) || !replay(theirs, this.rule)) return false
    for (let k = this.moves.length; k < theirs.length; k++) if (replay(theirs.slice(0, k), this.rule).turn === this.myColor) return false
    for (const p of theirs.slice(this.moves.length)) this.push(p)
    return true
  }
  acceptEnd({ end, moves }) {
    if (!this.playing) return false
    if (!['resign', 'time'].includes(end.type)) return false
    if (end.loser === this.id) {
      // 내가 졌다는 주장은 실제로 내 시간이 다 됐을 때만 인정
      if (end.type !== 'time' || !Array.isArray(moves)) return false
      const n = this.now()
      const mine = this.moves.length && replay(this.moves.slice(0, -1), this.rule).turn === this.myColor
      if (mine && moves.length === this.moves.length - 1 && n - this.prevTurnStart >= TURN_MS) this.moves = this.moves.slice(0, -1)
      else if (!this.myTurn || moves.length !== this.moves.length || n - this.turnStart < TURN_MS) return false
    } else if (end.loser !== this.peer.id) return false
    this.end = { type: end.type, loser: end.loser }
    return true
  }
}

// 같은 종목을 기다리는 두 사람을 짝지어 준다. id가 작은 쪽이 제안하고 방장이 된다.
export class Lobby {
  constructor({ id, send, onMatch, onCount = () => {}, newRoom, now = Date.now }) {
    Object.assign(this, { id, send, onMatch, onCount, newRoom, now })
    this.rule = null
    this.pending = null
    this.waiting = Object.fromEntries(Object.keys(RULES).map((k) => [k, new Map()]))
  }
  seek(rule) { this.rule = rule; this.pending = null; this.announce() }
  stop() {
    if (this.rule) this.send(this.rule, { t: 'unseek', from: this.id })
    this.rule = this.pending = null
  }
  announce() { this.lastSent = this.now(); this.send(this.rule, { t: 'seek', from: this.id }) }
  count(rule) { return this.waiting[rule].size }
  tick() {
    const n = this.now()
    for (const m of Object.values(this.waiting)) for (const [k, t] of m) if (n - t > 7000) m.delete(k)
    if (this.pending && n > this.pending.until) this.pending = null
    if (this.rule && n - this.lastSent >= 2000) this.announce()
    this.onCount()
  }
  receive(rule, m) {
    if (m.from === this.id) return
    const w = this.waiting[rule]
    if (m.t === 'seek') { if (w.size < 500) w.set(m.from, this.now()) } else w.delete(m.from)
    this.onCount()
    if (rule !== this.rule) return
    if (m.t === 'seek' && !this.pending && this.id < m.from) {
      this.pending = { to: m.from, room: this.newRoom(), until: this.now() + 5000 }
      this.send(rule, { t: 'offer', from: this.id, to: m.from, room: this.pending.room })
    } else if (m.t === 'offer' && m.to === this.id && !this.pending && /^[a-z0-9]{4,20}$/.test(m.room)) {
      this.send(rule, { t: 'accept', from: this.id, to: m.from, room: m.room })
      this.done({ room: m.room, host: false, expect: m.from, rule })
    } else if (m.t === 'accept' && m.to === this.id && this.pending?.room === m.room && this.pending.to === m.from) {
      this.done({ room: m.room, host: true, expect: m.from, rule })
    }
  }
  done(info) { this.rule = this.pending = null; this.onMatch(info) }
}
