/**
 * Test ajanı mesaj günlüğü: run sırasında enjekte edilen / beklenen / beklenmeyen mesajlar,
 * senaryo kartlarındaki adım satırlarıyla aynı görünümde (yön rozeti + Servis/Mesaj + Gönderen → Alıcı).
 * Satır açılınca parametreler salt-okunur ağaç olarak gösterilir.
 */
import { useState } from 'react'
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react'
import { formatValue as fmt, looseEqual } from '../../lib/valueCompare'

/** Sayfadaki ValueNode ile yapısal olarak uyumlu (expanded bayrakları yok sayılır). */
export type LogNode =
  | { kind: 'primitive'; value: string; typeName: string }
  | { kind: 'struct'; typeName: string; fields: { name: string; typeName: string; node: LogNode }[] }
  | { kind: 'array' | 'list'; typeName: string; items: LogNode[] }

export type LogParam = {
  id: number
  name: string
  typeName: string
  collectionKind: 'list' | 'array' | null
  /** Senaryodaki değer: IN'de gönderilen, OUT'ta beklenen. */
  node: LogNode
}

export type LogMessage = {
  kind: 'message'
  key: string
  ts: string
  runId: string
  /** IN = ajan bileşene gönderdi, OUT = bileşenden beklenen geldi/gelmedi, UNEXPECTED = senaryonun beklemediği frame */
  direction: 'IN' | 'OUT' | 'UNEXPECTED'
  serviceName: string
  messageName: string
  senderName: string
  receiverName: string
  status?: 'passed' | 'failed'
  /** OUT: frame hiç gelmediyse nedeni */
  missingReason?: string
  params: LogParam[]
  /** OUT: ajanın çözdüğü değerler, param id → değer */
  actual?: Record<string, unknown>
  size?: number
  payloadHex?: string
  /** UNEXPECTED: o sırada beklenen mesaj */
  expectedLabel?: string
}

export type LogRun = {
  kind: 'run'
  key: string
  ts: string
  runId: string
  phase: 'started' | 'finished'
  title: string
  status?: 'completed' | 'failed' | 'stopped'
  reason?: string
}

/** Handshake alanları: ajanın beklediği (expected) ya da bileşenden gelen (peer). */
export type HandshakeInfo = { interfaceId: number; senderId: number; version: number; hash: string }

/** Ajanın bir linkte gerçek bileşenle yaptığı arayüz handshake'i (run.link.handshake). */
export type LogHandshake = {
  kind: 'handshake'
  key: string
  ts: string
  runId: string
  interfaceName: string
  status: 'ok' | 'wrong_interface' | 'wrong_component' | 'version_mismatch' | 'contract_mismatch' | 'no_response'
  expected: HandshakeInfo | null
  peer: HandshakeInfo | null
  /** Bileşen ID'sini ada çevirir (yanlış bileşen satırı için) */
  componentLabel: (id: number) => string
}

export type LogEntry = LogMessage | LogRun | LogHandshake


const typeCls = 'font-mono text-brand-focus'

function ValueTree({ name, typeLabel, node, actual, compare }: {
  name: string
  typeLabel: string
  node: LogNode
  actual: unknown
  /** true: `actual` gösterilir, `node` beklenen olarak karşılaştırılır */
  compare: boolean
}) {
  if (node.kind === 'primitive') {
    const shown = compare ? actual : node.value
    const bad = compare && actual !== undefined && !looseEqual(node.value, actual)
    return (
      <div className="text-[11px] leading-5">
        <span className={`${typeCls} mr-1`}>{typeLabel}</span>
        <span className="font-mono text-ink">{name}</span>
        <span className="mx-1 text-ink-mute">=</span>
        <span className={`font-mono px-1 rounded ${bad ? 'bg-rose-50 text-rose-700' : compare && actual === undefined ? 'text-ink-mute' : 'bg-canvas text-ink'}`}>
          {fmt(compare && actual === undefined ? node.value : shown)}
        </span>
        {bad && <span className="ml-1.5 text-[10px] text-ink-mute">beklenen <span className="font-mono">{fmt(node.value)}</span></span>}
      </div>
    )
  }
  if (node.kind === 'struct') {
    const obj = (actual && typeof actual === 'object' && !Array.isArray(actual) ? actual : {}) as Record<string, unknown>
    return (
      <div className="text-[11px] leading-5">
        <span className={`${typeCls} mr-1`}>{typeLabel}</span>
        <span className="font-mono text-ink">{name}</span>
        <div className="pl-3 ml-1 border-l border-edge">
          {node.fields.map((f) => (
            <ValueTree key={f.name} name={f.name} typeLabel={f.typeName} node={f.node} actual={compare ? obj[f.name] : undefined} compare={compare} />
          ))}
        </div>
      </div>
    )
  }
  const arr = Array.isArray(actual) ? actual : []
  const count = compare && Array.isArray(actual) ? Math.max(arr.length, node.items.length) : node.items.length
  const lenBad = compare && Array.isArray(actual) && arr.length !== node.items.length
  return (
    <div className="text-[11px] leading-5">
      <span className={`${typeCls} mr-1`}>{typeLabel}</span>
      <span className="font-mono text-ink">{name}</span>
      <span className={`ml-1.5 text-[10px] ${lenBad ? 'text-rose-600' : 'text-ink-mute'}`}>
        {compare && Array.isArray(actual) ? arr.length : node.items.length} eleman{lenBad && ` (beklenen ${node.items.length})`}
      </span>
      {count > 0 && (
        <div className="pl-3 ml-1 border-l border-edge">
          {Array.from({ length: count }, (_, i) => {
            const item = node.items[i]
            if (!item) {
              return (
                <div key={i} className="text-[11px] leading-5">
                  <span className="font-mono text-ink-mute">[{i}]</span>
                  <span className="mx-1 text-ink-mute">=</span>
                  <span className="font-mono px-1 rounded bg-rose-50 text-rose-700">{fmt(arr[i])}</span>
                  <span className="ml-1.5 text-[10px] text-ink-mute">fazla</span>
                </div>
              )
            }
            return <ValueTree key={i} name={`[${i}]`} typeLabel={item.typeName} node={item} actual={compare ? arr[i] : undefined} compare={compare} />
          })}
        </div>
      )}
    </div>
  )
}

function hexDump(hex: string) {
  const bytes = hex.match(/.{1,2}/g) ?? []
  const rows: string[] = []
  for (let i = 0; i < bytes.length; i += 16) rows.push(`${i.toString(16).padStart(4, '0')}  ${bytes.slice(i, i + 16).join(' ')}`)
  return rows.join('\n')
}

const BADGE = {
  IN: { text: 'Gelen', cls: 'bg-sky-50 text-sky-700 border-sky-200', title: 'Ajan bileşene gönderdi' },
  OUT: { text: 'Giden', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', title: 'Bileşenden beklenen mesaj' },
  UNEXPECTED: { text: 'Beklenmeyen', cls: 'bg-amber-50 text-amber-700 border-amber-200', title: 'Senaryonun o anda beklemediği mesaj' },
} as const

function MessageRow({ m }: { m: LogMessage }) {
  const [open, setOpen] = useState(false)
  const badge = BADGE[m.direction]
  const compare = m.direction === 'OUT' && m.actual !== undefined
  const hasBody = m.params.length > 0 || Boolean(m.payloadHex) || Boolean(m.missingReason) || Boolean(m.expectedLabel)
  return (
    <div className="rounded-md">
      <button
        onClick={() => hasBody && setOpen((v) => !v)}
        className={`w-full flex items-center gap-1.5 pl-1 pr-1.5 py-1.5 rounded-md text-left transition-colors ${hasBody ? 'hover:bg-canvas' : 'cursor-default'}`}
      >
        <span className="font-mono text-[10px] text-ink-mute w-[52px] flex-shrink-0">{new Date(m.ts).toLocaleTimeString()}</span>
        <span
          className={`h-4 w-1 rounded-full flex-shrink-0 ${m.status === 'passed' ? 'bg-emerald-500' : m.status === 'failed' ? 'bg-rose-500' : 'bg-transparent'}`}
          title={m.status === 'passed' ? 'Doğrulandı' : m.status === 'failed' ? 'Hatalı' : undefined}
        />
        {hasBody
          ? open ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" /> : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />
          : <span className="w-[13px] flex-shrink-0" />}
        <span className={`flex-shrink-0 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border ${badge.cls}`} title={badge.title}>
          {badge.text}
        </span>
        <span className="text-sm text-ink flex-1 truncate">
          {m.serviceName ? `${m.serviceName}/${m.messageName}` : m.messageName}
          {m.missingReason && <span className="ml-1.5 text-[11px] text-rose-600">· alınmadı</span>}
        </span>
        {m.size !== undefined && <span className="flex-shrink-0 font-mono text-[10px] text-ink-mute">{m.size} B</span>}
        <span className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-ink-mute whitespace-nowrap" title="Gönderen → Alıcı">
          {m.senderName} <ArrowRight size={10} /> {m.receiverName}
        </span>
      </button>
      {open && (
        <div className="ml-[84px] mr-2 mb-1.5 pl-3 border-l border-edge space-y-0.5 py-0.5">
          {m.missingReason && <p className="text-[11px] text-rose-600">Mesaj gelmedi: {m.missingReason}. Beklenen değerler:</p>}
          {m.expectedLabel && <p className="text-[11px] text-ink-mute">O sırada beklenen: {m.expectedLabel}</p>}
          {m.direction !== 'UNEXPECTED' && m.params.length === 0 && <p className="text-[11px] text-ink-mute">Parametre yok.</p>}
          {m.params.map((p) => (
            <ValueTree
              key={p.id}
              name={p.name}
              typeLabel={p.collectionKind === 'list' ? `list<${p.typeName}>` : p.collectionKind === 'array' ? `${p.typeName}[]` : p.typeName}
              node={p.node}
              actual={compare ? m.actual?.[String(p.id)] : undefined}
              compare={compare}
            />
          ))}
          {m.payloadHex !== undefined && (
            <pre className="mt-1 text-[10px] leading-4 font-mono text-ink-soft whitespace-pre overflow-x-auto">
              {m.payloadHex ? hexDump(m.payloadHex) : '(boş payload)'}
              {m.size !== undefined && m.size > m.payloadHex.length / 2 && `\n… ${m.size - m.payloadHex.length / 2} bayt daha`}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

const RUN_STATUS = {
  completed: { text: 'geçti', cls: 'text-emerald-700' },
  failed: { text: 'kaldı', cls: 'text-rose-600' },
  stopped: { text: 'durduruldu', cls: 'text-ink-mute' },
} as const

function RunDivider({ r }: { r: LogRun }) {
  const st = r.status ? RUN_STATUS[r.status] : null
  return (
    <div className="flex items-center gap-2 py-1.5" title={r.reason}>
      <span className="font-mono text-[10px] text-ink-mute w-[52px] flex-shrink-0 pl-1">{new Date(r.ts).toLocaleTimeString()}</span>
      <span className="h-px flex-1 bg-edge" />
      <span className="text-[11px] font-medium text-ink-soft truncate max-w-[60%]">
        {r.title}
        <span className="text-ink-mute"> · </span>
        {r.phase === 'started' ? <span className="text-ink-mute">başladı</span> : <span className={st?.cls}>{st?.text}</span>}
        {r.phase === 'finished' && r.status === 'failed' && r.reason && <span className="text-ink-mute"> — {r.reason}</span>}
      </span>
      <span className="h-px flex-1 bg-edge" />
    </div>
  )
}

const OK_TONE = { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', bar: 'bg-emerald-500' }
const BAD_TONE = { cls: 'bg-rose-50 text-rose-700 border-rose-200', bar: 'bg-rose-500' }
const WARN_TONE = { cls: 'bg-amber-50 text-amber-700 border-amber-200', bar: 'bg-amber-400' }

const HANDSHAKE_STATUS = {
  ok: { text: 'uyumlu', ...OK_TONE },
  wrong_interface: { text: 'yanlış arayüz', ...BAD_TONE },
  wrong_component: { text: 'yanlış bileşen', ...BAD_TONE },
  version_mismatch: { text: 'versiyon farklı', ...BAD_TONE },
  contract_mismatch: { text: 'aynı versiyon, içerik farklı', ...BAD_TONE },
  no_response: { text: 'handshake gelmedi', ...WARN_TONE },
} as const

const ver = (v: number) => (v ? `v${v}` : 'kaydedilmemiş')

/** Satırın sağındaki açıklama: neyin uyuşmadığı, beklenen ↔ gelen. */
function handshakeDetail(h: LogHandshake): string {
  const { expected: e, peer: p } = h
  switch (h.status) {
    case 'ok': return p ? `${ver(p.version)} · ${p.hash.slice(0, 12)}` : ''
    case 'wrong_interface': return `gelen arayüz #${p?.interfaceId ?? '?'}`
    case 'wrong_component': return `beklenen ${e ? h.componentLabel(e.senderId) : '?'}, gelen ${p ? h.componentLabel(p.senderId) : '?'}`
    case 'version_mismatch': return `beklenen ${e ? ver(e.version) : '?'}, gelen ${p ? ver(p.version) : '?'}`
    case 'contract_mismatch': return `${e?.hash.slice(0, 12) ?? '?'} ≠ ${p?.hash.slice(0, 12) ?? '?'}`
    case 'no_response': return 'bileşen handshake göndermedi (eski üretilmiş kod?)'
  }
}

function HandshakeRow({ h }: { h: LogHandshake }) {
  const st = HANDSHAKE_STATUS[h.status]
  return (
    <div className="flex items-center gap-1.5 pl-1 pr-1.5 py-1.5">
      <span className="font-mono text-[10px] text-ink-mute w-[52px] flex-shrink-0">{new Date(h.ts).toLocaleTimeString()}</span>
      <span className={`h-4 w-1 rounded-full flex-shrink-0 ${st.bar}`} />
      <span className="w-[13px] flex-shrink-0" />
      <span className={`flex-shrink-0 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border ${st.cls}`}>Handshake</span>
      <span className="text-sm text-ink flex-1 truncate">
        {h.interfaceName || `arayüz #${h.peer?.interfaceId ?? h.expected?.interfaceId ?? '?'}`}
        <span className="text-[11px] text-ink-mute"> · {st.text}</span>
      </span>
      <span className="flex-shrink-0 font-mono text-[10px] text-ink-mute whitespace-nowrap">{handshakeDetail(h)}</span>
    </div>
  )
}

export default function MessageLog({ entries }: { entries: LogEntry[] }) {
  return (
    <div className="space-y-0.5">
      {entries.map((e) => (e.kind === 'run'
        ? <RunDivider key={e.key} r={e} />
        : e.kind === 'handshake' ? <HandshakeRow key={e.key} h={e} /> : <MessageRow key={e.key} m={e} />))}
    </div>
  )
}
