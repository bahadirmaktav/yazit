import { readFileSync } from 'node:fs'
import net from 'node:net'

import { WebSocketServer } from 'ws'

const HOST = process.env.TEST_AGENT_HOST || '127.0.0.1'
const PORT = Number(process.env.TEST_AGENT_PORT || 8787)
const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
// Tarayıcıdan gelen bağlantılarda izin verilen kökenler. Varsayılan: localhost / 127.0.0.1 (her port).
// Yazit başka bir adreste barındırılıyorsa: TEST_AGENT_ORIGINS=https://yazit.sirket.local (virgülle ayrılmış; * = hepsi)
const EXTRA_ORIGINS = (process.env.TEST_AGENT_ORIGINS || '')
  .split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i
const STEP_TIMEOUT_MS = 7000
// Arayüz handshake'i (üretilen servis kodundaki kHandshakeId ile aynı)
const HANDSHAKE_ID = 0xff00
const HANDSHAKE_TIMEOUT_MS = 2000

/**
 * Herhangi bir web sitesi tarayıcı üzerinden ws://127.0.0.1'e bağlanabilir; ajan TCP bağlantısı açıp port
 * dinleyebildiği için yalnızca Yazit'in kökenine izin verilir. Origin göndermeyen (tarayıcı dışı) istemciler kabul.
 */
function isAllowedOrigin(origin) {
  if (!origin) return true
  if (EXTRA_ORIGINS.includes('*')) return true
  const o = origin.replace(/\/+$/, '')
  return LOCAL_ORIGIN.test(o) || EXTRA_ORIGINS.some((e) => e.toLowerCase() === o.toLowerCase())
}

const wss = new WebSocketServer({
  host: HOST,
  port: PORT,
  verifyClient: ({ origin }) => {
    if (isAllowedOrigin(origin)) return true
    console.warn(`[yazit-test-agent] rejected connection from origin ${origin} ` +
      '(add it to TEST_AGENT_ORIGINS if this is your Yazit address)')
    return false
  },
})
const runs = new Map()

function nowIso() {
  return new Date().toISOString()
}

function send(ws, message) {
  ws.send(JSON.stringify(message))
}

function broadcastEvent(event, payload = {}) {
  const msg = { event, ts: nowIso(), payload }
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      send(client, msg)
    }
  }
}

function buildFrame(type, payload) {
  const header = Buffer.alloc(6)
  header.writeUInt16BE(type, 0)
  header.writeUInt32BE(payload.length, 2)
  return Buffer.concat([header, payload])
}

// Handshake: [u32 interface_id][u32 sender_id][u32 version][u64 contract_hash], big-endian
function encodeHandshake(interfaceId, senderId, version, hash) {
  const buf = Buffer.alloc(20)
  buf.writeUInt32BE(interfaceId >>> 0, 0)
  buf.writeUInt32BE(senderId >>> 0, 4)
  buf.writeUInt32BE(version >>> 0, 8)
  buf.writeBigUInt64BE(hash, 12)
  return buf
}

function decodeHandshake(payload) {
  if (payload.length < 20) return null
  return {
    interfaceId: payload.readUInt32BE(0),
    senderId: payload.readUInt32BE(4),
    version: payload.readUInt32BE(8),
    hash: payload.readBigUInt64BE(12),
  }
}

// UI'dan gelen link.handshakes: [{interfaceId, interfaceName, localId, remoteId, version, hash (16 hex)}]
// local = ajanın simüle ettiği bileşen, remote = test edilen gerçek bileşen
function planHandshakes(link) {
  const out = []
  for (const h of Array.isArray(link?.handshakes) ? link.handshakes : []) {
    if (typeof h?.hash !== 'string' || !/^[0-9a-f]{16}$/i.test(h.hash)) continue
    out.push({
      interfaceId: Number(h.interfaceId) || 0, interfaceName: String(h.interfaceName ?? ''),
      localId: Number(h.localId) || 0, remoteId: Number(h.remoteId) || 0,
      version: Number(h.version) || 0, hash: BigInt(`0x${h.hash}`),
    })
  }
  return out
}

const handshakeView = (interfaceId, senderId, version, hash) => ({ interfaceId, senderId, version, hash: hash.toString(16).padStart(16, '0') })

// Gerçek bileşenden gelen handshake'i üretilen koddaki sırayla kontrol eder. Frame kuyruğuna girmez.
function handleHandshake(runState, linkState, payload) {
  const peer = decodeHandshake(payload)
  if (!peer) return
  const local = linkState.handshakes.find((h) => h.interfaceId === peer.interfaceId)
  const status = !local ? 'wrong_interface'
    : peer.senderId !== local.remoteId ? 'wrong_component'
    : peer.version !== local.version ? 'version_mismatch'
    : peer.hash !== local.hash ? 'contract_mismatch'
    : 'ok'
  if (status !== 'ok') runState.handshakeError = `Handshake basarisiz (${linkState.peerName || linkState.linkId}): ${status}`
  broadcastEvent('run.link.handshake', {
    runId: runState.runId, scenarioKey: runState.scenarioKey, linkId: linkState.linkId, peerName: linkState.peerName,
    interfaceId: peer.interfaceId, interfaceName: local?.interfaceName ?? '', status,
    expected: local ? handshakeView(local.interfaceId, local.remoteId, local.version, local.hash) : null,
    peer: handshakeView(peer.interfaceId, peer.senderId, peer.version, peer.hash),
  })
  if (local) linkState.handshakeWaiters.get(local.interfaceId)?.()
  // Hata varsa diğer beklemeler de bitsin (run zaten düşecek)
  if (status !== 'ok') for (const done of [...linkState.handshakeWaiters.values()]) done()
}

// Link açılınca her arayüz için handshake gönderir ve bileşeninkini HANDSHAKE_TIMEOUT_MS kadar bekler.
// Gelmezse no_response yayınlanır ve run sürer (bileşen handshake'siz eski kod olabilir).
async function exchangeHandshakes(runState, linkState) {
  await Promise.all(linkState.handshakes.map((h) => new Promise((resolve) => {
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      linkState.handshakeWaiters.delete(h.interfaceId)
      resolve()
    }
    const timer = setTimeout(() => {
      broadcastEvent('run.link.handshake', {
        runId: runState.runId, scenarioKey: runState.scenarioKey, linkId: linkState.linkId, peerName: linkState.peerName,
        interfaceId: h.interfaceId, interfaceName: h.interfaceName, status: 'no_response',
        expected: handshakeView(h.interfaceId, h.remoteId, h.version, h.hash), peer: null,
      })
      done()
    }, HANDSHAKE_TIMEOUT_MS)
    linkState.handshakeWaiters.set(h.interfaceId, done)
    linkState.socket.write(buildFrame(HANDSHAKE_ID, encodeHandshake(h.interfaceId, h.localId, h.version, h.hash)))
  })))
}

function parsePrimitive(typeName, raw) {
  if (typeName === 'string') return String(raw ?? '')
  if (typeName === 'bool') {
    if (typeof raw === 'boolean') return raw
    if (typeof raw === 'number') return raw !== 0
    return String(raw ?? '').toLowerCase() === 'true'
  }
  const n = Number(raw ?? 0)
  return Number.isFinite(n) ? n : 0
}

function resolveTypeName(typeName, typeAliases) {
  if (!typeName || typeof typeName !== 'string') return typeName
  if (!typeAliases || typeof typeAliases !== 'object') return typeName
  return typeAliases[typeName] || typeName
}

function encodePrimitive(typeName, value, typeAliases) {
  const resolvedType = resolveTypeName(typeName, typeAliases)
  switch (resolvedType) {
    case 'uint8': { const b = Buffer.alloc(1); b.writeUInt8(parsePrimitive(resolvedType, value)); return b }
    case 'int8': { const b = Buffer.alloc(1); b.writeInt8(parsePrimitive(resolvedType, value)); return b }
    case 'uint16': { const b = Buffer.alloc(2); b.writeUInt16BE(parsePrimitive(resolvedType, value)); return b }
    case 'int16': { const b = Buffer.alloc(2); b.writeInt16BE(parsePrimitive(resolvedType, value)); return b }
    case 'uint32': { const b = Buffer.alloc(4); b.writeUInt32BE(parsePrimitive(resolvedType, value)); return b }
    case 'int32': { const b = Buffer.alloc(4); b.writeInt32BE(parsePrimitive(resolvedType, value)); return b }
    case 'uint64': { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.max(0, Math.trunc(parsePrimitive(resolvedType, value))))); return b }
    case 'int64': { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(Math.trunc(parsePrimitive(resolvedType, value)))); return b }
    case 'float': { const b = Buffer.alloc(4); b.writeFloatBE(parsePrimitive(resolvedType, value)); return b }
    case 'double': { const b = Buffer.alloc(8); b.writeDoubleBE(parsePrimitive(resolvedType, value)); return b }
    case 'bool': { const b = Buffer.alloc(1); b.writeUInt8(parsePrimitive(resolvedType, value) ? 1 : 0); return b }
    case 'string': {
      const str = Buffer.from(String(value ?? ''), 'utf8')
      const len = Buffer.alloc(4)
      len.writeUInt32BE(str.length)
      return Buffer.concat([len, str])
    }
    default:
      return Buffer.from([])
  }
}

function encodeNode(typeName, node, value, typeAliases) {
  if (!node || typeof node !== 'object' || node.kind === 'primitive') {
    return encodePrimitive(typeName, value, typeAliases)
  }
  if (node.kind === 'array') {
    const items = Array.isArray(node.items) ? node.items : []
    const values = Array.isArray(value) ? value : []
    return Buffer.concat(items.map((item, idx) => encodeNode(node.typeName, item, values[idx], typeAliases)))
  }
  if (node.kind === 'list') {
    const values = Array.isArray(value) ? value : []
    const itemNode = (Array.isArray(node.items) ? node.items[0] : null) ?? { kind: 'primitive', typeName: node.typeName }
    const len = Buffer.alloc(4)
    len.writeUInt32BE(values.length)
    return Buffer.concat([len, ...values.map((it) => encodeNode(node.typeName, itemNode, it, typeAliases))])
  }
  if (node.kind === 'struct') {
    const fields = Array.isArray(node.fields) ? node.fields : []
    const obj = value && typeof value === 'object' ? value : {}
    return Buffer.concat(fields.map((field) => encodeNode(field.typeName, field.node, obj[field.name], typeAliases)))
  }
  return Buffer.from([])
}

function coerceExpected(typeName, node, value, enumValues, typeAliases) {
  if (!node || typeof node !== 'object' || node.kind === 'primitive') {
    if (enumValues && typeof value === 'string') {
      const key = value.trim()
      const keyUpper = key.toUpperCase()
      const keyShort = keyUpper.includes('::') ? keyUpper.split('::').at(-1) : keyUpper
      const enumEntries = Object.entries(enumValues)
      const direct = enumEntries.find(([k]) => k === key)
      if (direct) return Number(direct[1])
      const upper = enumEntries.find(([k]) => k.toUpperCase() === keyUpper)
      if (upper) return Number(upper[1])
      const short = enumEntries.find(([k]) => {
        const normalized = k.toUpperCase()
        return normalized === keyShort || normalized.split('::').at(-1) === keyShort
      })
      if (short) return Number(short[1])
      const numeric = Number(key)
      if (Number.isFinite(numeric)) {
        return numeric
      }
    }
    return parsePrimitive(resolveTypeName(typeName, typeAliases), value)
  }
  if (node.kind === 'array') {
    const items = Array.isArray(node.items) ? node.items : []
    const values = Array.isArray(value) ? value : []
    return items.map((item, idx) => coerceExpected(node.typeName, item, values[idx], enumValues, typeAliases))
  }
  if (node.kind === 'list') {
    const values = Array.isArray(value) ? value : []
    const itemNode = (Array.isArray(node.items) ? node.items[0] : null) ?? { kind: 'primitive', typeName: node.typeName }
    return values.map((it) => coerceExpected(node.typeName, itemNode, it, enumValues, typeAliases))
  }
  if (node.kind === 'struct') {
    const out = {}
    const obj = value && typeof value === 'object' ? value : {}
    for (const field of (Array.isArray(node.fields) ? node.fields : [])) {
      out[field.name] = coerceExpected(field.typeName, field.node, obj[field.name], enumValues, typeAliases)
    }
    return out
  }
  return value
}

function decodePrimitive(typeName, payload, offset, typeAliases) {
  const resolvedType = resolveTypeName(typeName, typeAliases)
  switch (resolvedType) {
    case 'uint8': return { value: payload.readUInt8(offset), next: offset + 1 }
    case 'int8': return { value: payload.readInt8(offset), next: offset + 1 }
    case 'uint16': return { value: payload.readUInt16BE(offset), next: offset + 2 }
    case 'int16': return { value: payload.readInt16BE(offset), next: offset + 2 }
    case 'uint32': return { value: payload.readUInt32BE(offset), next: offset + 4 }
    case 'int32': return { value: payload.readInt32BE(offset), next: offset + 4 }
    case 'uint64': return { value: Number(payload.readBigUInt64BE(offset)), next: offset + 8 }
    case 'int64': return { value: Number(payload.readBigInt64BE(offset)), next: offset + 8 }
    case 'float': return { value: payload.readFloatBE(offset), next: offset + 4 }
    case 'double': return { value: payload.readDoubleBE(offset), next: offset + 8 }
    case 'bool': return { value: payload.readUInt8(offset) !== 0, next: offset + 1 }
    case 'string': {
      const size = payload.readUInt32BE(offset)
      const start = offset + 4
      const end = start + size
      return { value: payload.subarray(start, end).toString('utf8'), next: end }
    }
    default:
      return { value: null, next: offset }
  }
}

function decodeNode(typeName, node, payload, offset, typeAliases) {
  if (!node || typeof node !== 'object' || node.kind === 'primitive') {
    return decodePrimitive(typeName, payload, offset, typeAliases)
  }
  if (node.kind === 'array') {
    let next = offset
    const out = []
    for (const item of (Array.isArray(node.items) ? node.items : [])) {
      const decoded = decodeNode(node.typeName, item, payload, next, typeAliases)
      out.push(decoded.value)
      next = decoded.next
    }
    return { value: out, next }
  }
  if (node.kind === 'list') {
    let next = offset
    const count = payload.readUInt32BE(next)
    next += 4
    const out = []
    const itemNode = (Array.isArray(node.items) ? node.items[0] : null) ?? { kind: 'primitive', typeName: node.typeName }
    for (let i = 0; i < count; i += 1) {
      const decoded = decodeNode(node.typeName, itemNode, payload, next, typeAliases)
      out.push(decoded.value)
      next = decoded.next
    }
    return { value: out, next }
  }
  if (node.kind === 'struct') {
    let next = offset
    const out = {}
    for (const field of (Array.isArray(node.fields) ? node.fields : [])) {
      const decoded = decodeNode(field.typeName, field.node, payload, next, typeAliases)
      out[field.name] = decoded.value
      next = decoded.next
    }
    return { value: out, next }
  }
  return { value: null, next: offset }
}

function deepEquals(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) < 1e-6
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEquals(a[i], b[i])) return false
    }
    return true
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ak = Object.keys(a)
    const bk = Object.keys(b)
    if (ak.length !== bk.length) return false
    for (const k of ak) {
      if (!deepEquals(a[k], b[k])) return false
    }
    return true
  }
  return a === b
}

function createFrameReader(socket, linkState) {
  const queue = []
  const waiters = []
  let buf = Buffer.alloc(0)

  const flush = () => {
    while (queue.length > 0 && waiters.length > 0) {
      const waiter = waiters.shift()
      waiter.resolve(queue.shift())
    }
  }

  const parse = () => {
    while (buf.length >= 6) {
      const type = buf.readUInt16BE(0)
      const size = buf.readUInt32BE(2)
      if (buf.length < 6 + size) break
      const payload = buf.subarray(6, 6 + size)
      if (type === HANDSHAKE_ID && linkState.onHandshake) linkState.onHandshake(payload)
      else queue.push({ type, payload })
      buf = buf.subarray(6 + size)
    }
    flush()
  }

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    parse()
  })

  socket.on('close', () => {
    while (waiters.length > 0) {
      waiters.shift().reject(new Error('Socket kapandi'))
    }
  })

  socket.on('error', (err) => {
    while (waiters.length > 0) {
      waiters.shift().reject(err)
    }
  })

  linkState.frameReader = {
    nextFrame(timeoutMs = STEP_TIMEOUT_MS) {
      if (queue.length > 0) return Promise.resolve(queue.shift())
      return new Promise((resolve, reject) => {
        const waiter = {
          resolve: (frame) => {
            clearTimeout(timeout)
            resolve(frame)
          },
          reject: (err) => {
            clearTimeout(timeout)
            reject(err)
          },
        }
        // Zaman aşımında bekleyici kuyruktan çıkarılmalı; yoksa sonraki frame ona gidip kaybolur
        const timeout = setTimeout(() => {
          const idx = waiters.indexOf(waiter)
          if (idx >= 0) waiters.splice(idx, 1)
          reject(new Error('Mesaj bekleme zaman asimi'))
        }, timeoutMs)
        waiters.push(waiter)
      })
    },
  }
}

function connectLink(link, linkState, linkId = 'default') {
  if (!link || typeof link !== 'object') {
    return Promise.reject(new Error('Baglanti konfigurasyonu yok'))
  }
  const host = typeof link.host === 'string' && link.host.trim().length > 0 ? link.host : '127.0.0.1'
  const port = Number(link.port)
  const role = link.role === 'SERVER' ? 'SERVER' : 'CLIENT'
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return Promise.reject(new Error('Gecersiz baglanti portu'))
  }

  // 0.0.0.0 yalnızca dinleme adresidir; ona bağlanılamaz. Rol fallback'lerinde
  // client yerelden bağlanır, server ise tüm arayüzlerde dinler.
  const clientHost = host === '0.0.0.0' ? '127.0.0.1' : host
  const connectAsClient = () => new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: clientHost, port })
    const timeout = setTimeout(() => {
      socket.destroy()
      reject(new Error(`${clientHost}:${port} baglantisi zaman asimina ugradi`))
    }, 2000)
    socket.once('connect', () => {
      clearTimeout(timeout)
      linkState.socket = socket
      createFrameReader(socket, linkState)
      resolve(socket)
    })
    socket.once('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
  })

  const connectAsServer = () => new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      linkState.server = server
      linkState.socket = socket
      createFrameReader(socket, linkState)
      clearTimeout(timeout)
      resolve(socket)
    })
    linkState.server = server
    server.once('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
    server.listen(port, '0.0.0.0')
    const timeout = setTimeout(() => {
      server.close()
      reject(new Error(`SERVER baglantisi beklenirken zaman asimi: 0.0.0.0:${port}`))
    }, 5000)
  })

  if (role === 'CLIENT') {
    return connectAsClient().catch((err) => {
      const code = err && typeof err === 'object' ? err.code : undefined
      if (code === 'ECONNREFUSED') {
        broadcastEvent('run.link.role_fallback', { linkId, reason: 'client_refused', fallbackRole: 'SERVER', host, port })
        return connectAsServer()
      }
      throw err
    })
  }

  return connectAsServer().catch((err) => {
    const code = err && typeof err === 'object' ? err.code : undefined
    if (code === 'EADDRINUSE') {
      broadcastEvent('run.link.role_fallback', { linkId, reason: 'server_port_in_use', fallbackRole: 'CLIENT', host, port })
      return connectAsClient()
    }
    throw err
  })
}

function closeRunResources(runState) {
  for (const link of runState.links?.values() ?? []) {
    try { link.socket?.destroy() } catch {}
    try { link.server?.close() } catch {}
  }
}

// Plan, birden çok link içerebilir (plan.links). Eski tekil plan.link 'default' linki olur.
// Her link kendi soketi ve frame kuyruğuyla bağımsızdır; hepsi aynı event loop'ta çalışır.
function planLinks(plan) {
  if (Array.isArray(plan.links) && plan.links.length > 0) {
    return plan.links.map((link, i) => ({ ...link, linkId: String(link?.linkId ?? `link-${i}`) }))
  }
  if (plan.link && typeof plan.link === 'object') return [{ ...plan.link, linkId: 'default' }]
  return []
}

async function executeRun(runId) {
  const runState = runs.get(runId)
  if (!runState) return
  const plan = runState.plan
  const scenarioKey = typeof plan.scenarioKey === 'string' ? plan.scenarioKey : ''
  const steps = Array.isArray(plan.steps) ? plan.steps : []
  const typeAliases = typeof plan.typeAliases === 'object' && plan.typeAliases !== null ? plan.typeAliases : {}

  try {
    const links = planLinks(plan)
    if (links.length === 0) throw new Error('Baglanti konfigurasyonu yok')
    runState.runId = runId
    runState.scenarioKey = scenarioKey
    for (const link of links) {
      const linkState = {
        linkId: link.linkId, peerName: link.peerName, socket: null, server: null, frameReader: null,
        handshakes: planHandshakes(link), handshakeWaiters: new Map(),
      }
      linkState.onHandshake = (payload) => handleHandshake(runState, linkState, payload)
      runState.links.set(link.linkId, linkState)
    }
    await Promise.all(links.map(async (link) => {
      try {
        await connectLink(link, runState.links.get(link.linkId), link.linkId)
      } catch (err) {
        const label = link.peerName || link.linkId
        throw new Error(`${label} linki acilamadi: ${err instanceof Error ? err.message : err}`)
      }
      broadcastEvent('run.link.connected', { runId, scenarioKey, linkId: link.linkId, peerName: link.peerName })
      await exchangeHandshakes(runState, runState.links.get(link.linkId))
    }))
    if (runState.handshakeError) throw new Error(runState.handshakeError)
    const defaultLinkId = links[0].linkId
    broadcastEvent('run.started', { runId, stepCount: steps.length, scenarioKey, linkCount: links.length })

    for (const step of steps) {
      if (runState.stopRequested) throw new Error('Run durduruldu')
      if (runState.handshakeError) throw new Error(runState.handshakeError)
      const stepId = String(step?.stepId ?? '')
      const direction = step?.direction === 'IN' ? 'IN' : 'OUT'
      const messageId = Number(step?.messageId)
      const params = Array.isArray(step?.params) ? step.params : []
      const paramStatus = {}
      const linkId = step?.linkId != null ? String(step.linkId) : defaultLinkId
      const link = runState.links.get(linkId)
      if (!link) {
        for (const p of params) paramStatus[String(p?.id ?? 0)] = 'failed'
        broadcastEvent('run.step.result', { runId, scenarioKey, stepId, direction, messageName: step?.messageName || 'message', status: 'failed', paramStatus })
        throw new Error(`Adim icin link bulunamadi: ${linkId}`)
      }

      if (!Number.isInteger(messageId) || messageId <= 0) {
        for (const p of params) paramStatus[String(p?.id ?? 0)] = 'failed'
        broadcastEvent('run.step.result', { runId, scenarioKey, stepId, direction, messageName: step?.messageName || 'message', status: 'failed', paramStatus })
        throw new Error(`Step messageId gecersiz: ${stepId}`)
      }

      if (direction === 'IN') {
        const payload = Buffer.concat(params.map((p) => encodeNode(p.wireType || p.typeName, p.node, p.value, typeAliases)))
        link.socket.write(buildFrame(messageId, payload))
        for (const p of params) paramStatus[String(p?.id ?? 0)] = 'passed'
        broadcastEvent('run.message.injected', { runId, scenarioKey, stepId, linkId, messageId, messageName: step?.messageName || 'message', size: payload.length })
        broadcastEvent('run.step.result', { runId, scenarioKey, stepId, direction, messageName: step?.messageName || 'message', status: 'passed', paramStatus })
        continue
      }

      let matchedFrame = null
      let waitError = null
      const deadline = Date.now() + STEP_TIMEOUT_MS
      while (!matchedFrame && Date.now() < deadline) {
        const left = Math.max(100, deadline - Date.now())
        let frame
        try {
          frame = await link.frameReader.nextFrame(left)
        } catch (err) {
          waitError = err
          break
        }
        if (frame.type !== messageId) {
          broadcastEvent('run.message.observed', {
            runId, scenarioKey, stepId, linkId, observedMessageId: frame.type, expectedMessageId: messageId,
            size: frame.payload.length, payloadHex: frame.payload.subarray(0, 256).toString('hex'),
          })
          continue
        }
        matchedFrame = frame
      }

      if (!matchedFrame) {
        for (const p of params) paramStatus[String(p?.id ?? 0)] = 'failed'
        const reason = waitError instanceof Error ? waitError.message : 'Mesaj bekleme zaman asimi'
        broadcastEvent('run.step.result', { runId, scenarioKey, stepId, linkId, direction, messageName: step?.messageName || 'message', status: 'failed', paramStatus, reason })
        throw new Error(`Beklenen mesaj alinmadi: ${messageId}`)
      }

      let off = 0
      let failed = false
      const compareDetails = []
      // Decoded values of every parameter (not only mismatches) so the UI message log can show them
      const values = {}
      for (const p of params) {
        const wireType = p.wireType || p.typeName
        const decoded = decodeNode(wireType, p.node, matchedFrame.payload, off, typeAliases)
        off = decoded.next
        values[String(p?.id ?? 0)] = decoded.value
        const expected = coerceExpected(wireType, p.node, p.value, p.enumValues, typeAliases)
        const ok = deepEquals(decoded.value, expected)
        paramStatus[String(p?.id ?? 0)] = ok ? 'passed' : 'failed'
        if (!ok) {
          compareDetails.push({
            paramId: p?.id ?? 0,
            name: p?.name ?? '',
            wireType,
            expected,
            actual: decoded.value,
            rawInput: p?.value,
          })
        }
        if (!ok) failed = true
      }

      broadcastEvent('run.step.result', {
        runId,
        scenarioKey,
        stepId,
        linkId,
        direction,
        messageName: step?.messageName || 'message',
        status: failed ? 'failed' : 'passed',
        paramStatus,
        compareDetails,
        values,
        size: matchedFrame.payload.length,
      })
      if (failed) throw new Error(`Parametre dogrulamasi basarisiz: ${stepId}`)
    }

    broadcastEvent('run.finished', { runId, scenarioKey, status: 'completed' })
  } catch (err) {
    broadcastEvent('run.finished', {
      runId,
      scenarioKey,
      status: runState.stopRequested ? 'stopped' : 'failed',
      reason: err instanceof Error ? err.message : 'Run failed',
    })
  } finally {
    closeRunResources(runState)
    runs.delete(runId)
  }
}

function handleCommand(ws, data) {
  const id = typeof data.id === 'string' ? data.id : null
  const method = typeof data.method === 'string' ? data.method : null
  const params = typeof data.params === 'object' && data.params !== null ? data.params : {}

  if (!id || !method) {
    send(ws, {
      id: id || 'unknown',
      error: { code: 'INVALID_REQUEST', message: 'id and method are required' },
    })
    return
  }

  if (method === 'agent.hello') {
    send(ws, { id, result: { name: 'yazit-test-agent', version: VERSION, protocol: 1 } })
    return
  }

  if (method === 'agent.health') {
    send(ws, { id, result: { status: 'ok', uptimeSeconds: Math.floor(process.uptime()), activeRuns: runs.size } })
    return
  }

  if (method === 'run.start') {
    const runId = typeof params.runId === 'string' && params.runId.trim().length > 0 ? params.runId : `run-${Date.now()}`
    const plan = typeof params.plan === 'object' && params.plan !== null ? params.plan : { steps: [] }
    const runState = { startedAt: nowIso(), plan, stopRequested: false, links: new Map() }
    runs.set(runId, runState)
    send(ws, { id, result: { runId, status: 'started' } })

    const scenarioKey = typeof plan.scenarioKey === 'string' ? plan.scenarioKey : ''
    const steps = Array.isArray(plan.steps) ? plan.steps : []
    broadcastEvent('run.plan.accepted', { runId, stepCount: steps.length, scenarioKey })
    void executeRun(runId)
    return
  }

  if (method === 'link.check') {
    const host = typeof params.host === 'string' && params.host.trim().length > 0 ? params.host : '127.0.0.1'
    const port = Number(params.port)
    const role = params.role === 'SERVER' ? 'SERVER' : 'CLIENT'
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      send(ws, { id, result: { connected: false, reason: 'Gecersiz port' } })
      return
    }
    if (role === 'SERVER') {
      send(ws, { id, result: { connected: true, note: 'SERVER rolunde baglanti gelen taraftan acilir.' } })
      return
    }
    const socket = net.createConnection({ host, port })
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      send(ws, { id, result })
    }
    const timeout = setTimeout(() => {
      socket.destroy()
      finish({ connected: false, reason: `${host}:${port} baglantisi zaman asimina ugradi` })
    }, 1500)
    socket.once('connect', () => {
      socket.end()
      finish({ connected: true })
    })
    socket.once('error', (err) => {
      finish({ connected: false, reason: err.message })
    })
    return
  }

  if (method === 'run.stop') {
    const runId = typeof params.runId === 'string' ? params.runId : ''
    if (!runId || !runs.has(runId)) {
      send(ws, { id, error: { code: 'NOT_FOUND', message: 'run not found' } })
      return
    }
    const runState = runs.get(runId)
    runState.stopRequested = true
    closeRunResources(runState)
    send(ws, { id, result: { runId, status: 'stopped' } })
    broadcastEvent('run.stopped', { runId })
    return
  }

  send(ws, { id, error: { code: 'METHOD_NOT_FOUND', message: `unknown method: ${method}` } })
}

wss.on('connection', (ws) => {
  send(ws, {
    event: 'agent.connected',
    ts: nowIso(),
    payload: { message: 'connected to yazit-test-agent' },
  })

  ws.on('message', (raw) => {
    try {
      const data = JSON.parse(String(raw))
      handleCommand(ws, data)
    } catch {
      send(ws, {
        id: 'unknown',
        error: { code: 'INVALID_JSON', message: 'payload must be valid JSON' },
      })
    }
  })
})

setInterval(() => {
  broadcastEvent('agent.heartbeat', {
    uptimeSeconds: Math.floor(process.uptime()),
    activeRuns: runs.size,
  })
}, 3000)

console.log(`[yazit-test-agent] ${VERSION} listening on ws://${HOST}:${PORT}`)
