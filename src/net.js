// 공개 MQTT 중계 서버 여러 곳에 동시에 붙어서, 하나가 죽어도 대국이 이어지게 한다.
import mqtt from 'mqtt'

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
const PREFIX = 'pool3d-xxoyeon22/v1/'

export const rand = (n) => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
  return [...crypto.getRandomValues(new Uint8Array(n))].map((v) => abc[v % abc.length]).join('')
}

export class Net {
  constructor(onStatus = () => {}) {
    this.handlers = new Map()
    this.seen = new Set()
    this.clients = BROKERS.map((url) => {
      const c = mqtt.connect(url, { clientId: 'pool_' + rand(14), reconnectPeriod: 3000, connectTimeout: 10000, keepalive: 30, queueQoSZero: false })
      c.on('connect', () => {
        for (const t of this.handlers.keys()) c.subscribe(PREFIX + t)
        onStatus(this.online)
      })
      c.on('close', () => onStatus(this.online))
      c.on('error', () => {})
      c.on('message', (topic, buf) => this.receive(topic.slice(PREFIX.length), buf))
      return c
    })
  }
  get online() { return this.clients.some((c) => c.connected) }
  receive(topic, buf) {
    if (buf.length > 20000) return
    let m
    try { m = JSON.parse(buf.toString()) } catch { return }
    if (!m || typeof m.mid !== 'string' || typeof m.from !== 'string' || this.seen.has(m.mid)) return
    this.seen.add(m.mid)
    if (this.seen.size > 3000) this.seen = new Set([...this.seen].slice(-1000))
    this.handlers.get(topic)?.(m)
  }
  sub(topic, fn) {
    this.handlers.set(topic, fn)
    for (const c of this.clients) if (c.connected) c.subscribe(PREFIX + topic)
  }
  unsub(topic) {
    this.handlers.delete(topic)
    for (const c of this.clients) if (c.connected) c.unsubscribe(PREFIX + topic)
  }
  pub(topic, msg) {
    const s = JSON.stringify({ ...msg, mid: rand(12) })
    for (const c of this.clients) if (c.connected) c.publish(PREFIX + topic, s)
  }
}

// 탭이 뒤로 가도 느려지지 않는 1초 틱
export function ticker(fn) {
  const url = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),1000)']))
  const w = new Worker(url)
  w.onmessage = fn
}
