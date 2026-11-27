import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowRight, ChevronDown, ChevronRight, Cpu, Download, Eye, EyeOff, FlaskConical, GripVertical, Library, Link2, Lock, Pencil,
  Pause, Play, Plus, RotateCcw, Square, Trash2, TriangleAlert, Unlink, Upload, Workflow, X,
} from 'lucide-react'
import {
  componentsApi, interfacesApi, messagesApi, parametersApi, projectsApi, scenarioEntriesApi, scenariosApi, servicesApi, typesApi,
} from '../api/client'
import type { Component, CustomType, Interface, Parameter, ScenarioEntry, TestScenario } from '../api/types'
import {
  SKIP_REASON_TEXT, peerOfMessage, projectSystemStep, type ProjectedStep, type SystemMessageMeta,
} from '../lib/scenarioProjection'
import { TestAgentClient, type AgentEvent } from '../api/testAgentClient'
import MessageLog, { type LogEntry } from '../components/testtool/MessageLog'
import { formatValue, looseEqual, valueAt } from '../lib/valueCompare'
import Logo from '../components/ui/Logo'
import Modal from '../components/ui/Modal'
import {
  PANEL_TONE, btnGhost, btnPrimary, dashedAdd, iconBtn, iconBtnDanger, inputCls, labelCls, panelLabel, panelTile,
  sectionLabel, segment, segmentGroup,
} from '../components/ui/styles'

type RuntimeRole = 'SERVER' | 'CLIENT'

// Rol, simüle edilen karşı bileşenin (test ajanının) rolüdür. SERVER ise ajan tüm ağ
// arayüzlerinde dinler (başka kartlar da bağlanabilir); host yalnızca CLIENT rolünde
// (gerçek bileşenin adresi) anlamlıdır.
const LOCAL_HOST = '127.0.0.1'
const LISTEN_ALL = '0.0.0.0'
const effectiveHost = (cfg: { role: RuntimeRole; host: string }) =>
  cfg.role === 'SERVER' ? LISTEN_ALL : cfg.host.trim() || LOCAL_HOST
type StepDirection = 'OUT' | 'IN'

type LinkConfig = {
  role: RuntimeRole
  host: string
  port: string
}

type LinkState = 'disconnected' | 'checking' | 'connected'

function keyFor(primaryId: number, peerId: number) {
  return `${primaryId}:${peerId}`
}

function mkId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const PRIMITIVES = new Set(['uint8', 'uint16', 'uint32', 'uint64', 'int8', 'int16', 'int32', 'int64', 'float', 'double', 'bool', 'string'])

type MessageOption = {
  id: number
  label: string
  direction: StepDirection
  parameters: Parameter[]
}

type ValueNode =
  | { kind: 'primitive'; value: string; typeName: string }
  | { kind: 'struct'; expanded: boolean; typeName: string; fields: { name: string; typeName: string; node: ValueNode }[] }
  | { kind: 'array'; expanded: boolean; typeName: string; items: ValueNode[] }
  | { kind: 'list'; expanded: boolean; typeName: string; items: ValueNode[] }

type StepParam = { id: number; name: string; typeName: string; node: ValueNode; expanded: boolean; collectionKind: 'list' | 'array' | null }
type StepDraft = {
  id: string
  title: string
  messageId?: number
  params: StepParam[]
  expanded: boolean
  /** Bileşen senaryosunda bileşenin gözünden yön; sistem senaryosunda kullanılmaz. */
  direction: StepDirection
}
/** `id` = DB'deki senaryo id'si (string). */
type ScenarioDraft = { id: string; dbId: number; name: string; steps: StepDraft[]; collapsed: boolean }
/** `values`: OUT adımında ajanın çözdüğü gelen değerler (param id → değer). */
type StepRunStatus = { status: 'running' | 'passed' | 'failed'; paramStatus: Record<number, 'passed' | 'failed'>; values?: Record<string, unknown> }

/** Ajan günlüğündeki olay (seq: liste kırpılsa da sabit kalan anahtar). */
type LoggedEvent = AgentEvent & { seq: number }
type RunPlanInfo = {
  componentId: number
  title: string
  steps: Record<string, { messageId?: number; direction: StepDirection; peerId: number; params: StepParam[] }>
}
const LOG_LIMIT = 500

/** scenariosByComponent içinde sistem senaryolarının tutulduğu anahtar (bileşen id'leri 1'den başlar). */
const SYSTEM_OWNER = 0
const AUTOSAVE_MS = 600

type ScenarioBundleParam = {
  id: number
  name: string
  typeName: string
  collectionKind: 'list' | 'array' | null
  node: ValueNode
}

type ScenarioBundleStep = {
  title: string
  messageId?: number
  direction: StepDirection
  params: ScenarioBundleParam[]
}

type ScenarioBundleScenario = {
  name: string
  steps: ScenarioBundleStep[]
}

type ScenarioBundle = {
  schemaVersion: '1.0'
  kind: 'idl-test-scenarios'
  component: {
    id: number
    name: string
  }
  exportedAt: string
  scenarios: ScenarioBundleScenario[]
}

function isPrimitive(typeName: string, customTypes: CustomType[]) {
  return PRIMITIVES.has(typeName) || !customTypes.some((t) => t.name === typeName)
}

function baseNode(typeName: string, customTypes: CustomType[]): ValueNode {
  if (isPrimitive(typeName, customTypes)) return { kind: 'primitive', value: '', typeName }
  const ct = customTypes.find((t) => t.name === typeName)
  if (!ct || ct.kind !== 'STRUCT') return { kind: 'primitive', value: '', typeName }
  return {
    kind: 'struct',
    expanded: false,
    typeName,
    fields: ct.fields.map((f) => ({
      name: f.name,
      typeName: f.type_name ?? 'uint8',
      node: f.collection_kind === 'array'
        ? { kind: 'array', expanded: true, typeName: f.type_name ?? 'uint8', items: Array.from({ length: f.array_size ?? 0 }, () => baseNode(f.type_name ?? 'uint8', customTypes)) }
        : f.collection_kind === 'list'
          ? { kind: 'list', expanded: true, typeName: f.type_name ?? 'uint8', items: [] }
          : baseNode(f.type_name ?? 'uint8', customTypes),
    })),
  }
}

function paramNode(p: Parameter, customTypes: CustomType[]): ValueNode {
  if (p.collection_kind === 'array') {
    return { kind: 'array', expanded: false, typeName: p.type_name, items: Array.from({ length: p.array_size ?? 0 }, () => baseNode(p.type_name, customTypes)) }
  }
  if (p.collection_kind === 'list') {
    return { kind: 'list', expanded: false, typeName: p.type_name, items: [] }
  }
  return baseNode(p.type_name, customTypes)
}

function sanitizeNode(raw: unknown): ValueNode | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<ValueNode>
  if (candidate.kind === 'primitive') {
    return { kind: 'primitive', typeName: String(candidate.typeName ?? ''), value: String((candidate as { value?: unknown }).value ?? '') }
  }
  if (candidate.kind === 'struct') {
    const fieldsRaw = (candidate as { fields?: unknown }).fields
    if (!Array.isArray(fieldsRaw)) return null
    const fields = fieldsRaw
      .map((field) => {
        if (!field || typeof field !== 'object') return null
        const rec = field as { name?: unknown; typeName?: unknown; node?: unknown }
        const node = sanitizeNode(rec.node)
        if (!node) return null
        return { name: String(rec.name ?? ''), typeName: String(rec.typeName ?? ''), node }
      })
      .filter((x): x is { name: string; typeName: string; node: ValueNode } => Boolean(x))
    return { kind: 'struct', expanded: false, typeName: String(candidate.typeName ?? ''), fields }
  }
  if (candidate.kind === 'array' || candidate.kind === 'list') {
    const itemsRaw = (candidate as { items?: unknown }).items
    if (!Array.isArray(itemsRaw)) return null
    const items = itemsRaw.map((item) => sanitizeNode(item)).filter((x): x is ValueNode => Boolean(x))
    return { kind: candidate.kind, expanded: false, typeName: String(candidate.typeName ?? ''), items }
  }
  return null
}

/** Kaydedilen JSON'a UI'ya özel `expanded` bayrakları girmez (açıp kapamak kayıt tetiklemesin). */
function stripExpanded(node: ValueNode): unknown {
  if (node.kind === 'primitive') return node
  if (node.kind === 'struct') {
    return { kind: 'struct', typeName: node.typeName, fields: node.fields.map((f) => ({ name: f.name, typeName: f.typeName, node: stripExpanded(f.node) })) }
  }
  return { kind: node.kind, typeName: node.typeName, items: node.items.map((it) => stripExpanded(it)) }
}

function stepToJson(st: StepDraft, system: boolean) {
  return {
    title: st.title,
    messageId: st.messageId,
    ...(system ? {} : { direction: st.direction }),
    params: st.params.map((p) => ({ id: p.id, name: p.name, typeName: p.typeName, collectionKind: p.collectionKind, node: stripExpanded(p.node) })),
  }
}

function scenarioSnapshot(s: ScenarioDraft, system: boolean) {
  return JSON.stringify({ name: s.name, steps: s.steps.map((st) => stepToJson(st, system)) })
}

function stepsFromJson(stepsRaw: unknown): StepDraft[] {
  if (!Array.isArray(stepsRaw)) return []
  return stepsRaw.map((step) => {
    const safeStep = (step ?? {}) as Partial<ScenarioBundleStep>
    const paramsRaw = Array.isArray(safeStep.params) ? safeStep.params : []
    return {
      id: mkId('step'),
      title: String(safeStep.title ?? 'Test Adimi'),
      messageId: Number((safeStep as { messageId?: unknown }).messageId ?? 0) || undefined,
      direction: safeStep.direction === 'IN' ? 'IN' : 'OUT',
      expanded: false,
      params: paramsRaw.map((param) => {
        const safeParam = param as Partial<ScenarioBundleParam>
        const sanitized = sanitizeNode(safeParam.node)
        return {
          id: Number(safeParam.id ?? 0),
          name: String(safeParam.name ?? 'param'),
          typeName: String(safeParam.typeName ?? 'uint8'),
          collectionKind: safeParam.collectionKind === 'array' || safeParam.collectionKind === 'list' ? safeParam.collectionKind : null,
          node: sanitized ?? { kind: 'primitive', value: '', typeName: String(safeParam.typeName ?? 'uint8') },
          expanded: false,
        }
      }),
    }
  })
}

function scenarioFromDb(sc: TestScenario): ScenarioDraft {
  return { id: String(sc.id), dbId: sc.id, name: sc.name, steps: stepsFromJson(sc.steps), collapsed: false }
}

function nodeToPlain(node: ValueNode): unknown {
  if (node.kind === 'primitive') return node.value
  if (node.kind === 'array' || node.kind === 'list') return node.items.map((it) => nodeToPlain(it))
  const out: Record<string, unknown> = {}
  for (const field of node.fields) out[field.name] = nodeToPlain(field.node)
  return out
}

export default function TestToolRunnerPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const pid = Number(projectId)
  const navigate = useNavigate()
  const [projectName, setProjectName] = useState('Proje')
  const [components, setComponents] = useState<Component[]>([])
  const [interfaces, setInterfaces] = useState<Interface[]>([])
  const [customTypes, setCustomTypes] = useState<CustomType[]>([])
  const [messagesByComponent, setMessagesByComponent] = useState<Record<number, MessageOption[]>>({})
  const [loading, setLoading] = useState(true)
  const [configs, setConfigs] = useState<Record<string, LinkConfig>>({})
  const [linkConnections, setLinkConnections] = useState<Record<string, LinkState>>({})
  const [peerPanelExpanded, setPeerPanelExpanded] = useState<Record<string, boolean>>({})
  // Bileşen senaryoları sahip bileşenin id'si altında, sistem senaryoları SYSTEM_OWNER altında
  const [scenariosByComponent, setScenariosByComponent] = useState<Record<number, ScenarioDraft[]>>({})
  const [entriesByComponent, setEntriesByComponent] = useState<Record<number, ScenarioEntry[]>>({})
  const [systemMeta, setSystemMeta] = useState<Record<number, SystemMessageMeta>>({})
  // Koşum durumları kart + senaryo bazında (`${compId}:${scenarioId}` → adım id → durum); kaydedilmez
  const [stepStatus, setStepStatus] = useState<Record<string, Record<string, StepRunStatus>>>({})
  const [showSkipped, setShowSkipped] = useState<Record<string, boolean>>({})
  // Karta bağlı sistem senaryolarının açık/kapalı durumu kart bazında (paylaşılan senaryoyu etkilemez)
  const [linkedCollapsed, setLinkedCollapsed] = useState<Record<string, boolean>>({})
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // Sağdan açılan çekmece: senaryo kütüphanesi ya da test ajanı (aynı anda biri)
  const [drawer, setDrawer] = useState<'library' | 'agent' | null>(null)
  const libraryOpen = drawer === 'library'
  const agentDrawerOpen = drawer === 'agent'
  const toggleDrawer = (d: 'library' | 'agent') => setDrawer((prev) => (prev === d ? null : d))
  // Senaryo kütüphanesi (çekmece) görünüm durumu — kaydedilmez
  const [libFilter, setLibFilter] = useState<'all' | 'system' | 'component'>('all')
  const [libQuery, setLibQuery] = useState('')
  const [libGroupClosed, setLibGroupClosed] = useState<Record<number, boolean>>({})
  const [libCollapsed, setLibCollapsed] = useState<Record<string, boolean>>({})
  const [linkModal, setLinkModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string }>({ open: false, componentId: null, scenarioId: '' })
  const savedSnapshots = useRef<Record<string, string>>({})
  const [addStepModal, setAddStepModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null }>({ open: false, componentId: null, scenarioId: null })
  const [editScenarioModal, setEditScenarioModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null; name: string }>({ open: false, componentId: null, scenarioId: null, name: '' })
  const [editStepModal, setEditStepModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null; stepId: string | null; title: string }>({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })
  const [stepDirection, setStepDirection] = useState<StepDirection>('OUT')
  const [stepMessageId, setStepMessageId] = useState('')
  const [runningScenarioKey, setRunningScenarioKey] = useState<string | null>(null)
  const [importedFileByComponent, setImportedFileByComponent] = useState<Record<number, string>>({})
  const [agentUrl, setAgentUrl] = useState('ws://127.0.0.1:8787')
  const [agentState, setAgentState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected')
  const [agentEvents, setAgentEvents] = useState<LoggedEvent[]>([])
  // Ajan günlüğü: kayıt (duraklatılınca yeni olaylar listeye girmez; run durumu yine güncellenir), görünüm, süzgeç
  const [recording, setRecording] = useState(true)
  const recordingRef = useRef(true)
  const eventSeq = useRef(0)
  const [logView, setLogView] = useState<'messages' | 'events'>('messages')
  const [logQuery, setLogQuery] = useState('')
  const [logOnlyFailed, setLogOnlyFailed] = useState(false)
  const [logAutoScroll, setLogAutoScroll] = useState(true)
  const logScrollRef = useRef<HTMLDivElement>(null)
  /** runId → koşturulan plan (mesaj günlüğünde gönderilen/beklenen değerleri göstermek için) */
  const runPlansRef = useRef<Record<string, RunPlanInfo>>({})
  const [activeComponentsPanelOpen, setActiveComponentsPanelOpen] = useState(false)
  const [agentClient, setAgentClient] = useState<TestAgentClient | null>(null)
  const [activeRunByScenario, setActiveRunByScenario] = useState<Record<string, string>>({})
  const [activeComponentIds, setActiveComponentIds] = useState<number[]>([])
  const [visibleComponentIds, setVisibleComponentIds] = useState<number[]>([])

  const componentById = useMemo(
    () => components.reduce<Record<number, Component>>((acc, comp) => {
      acc[comp.id] = comp
      return acc
    }, {}),
    [components],
  )

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const [compsRes, ifacesRes, typesRes, projectsRes] = await Promise.all([
          componentsApi.list(pid),
          interfacesApi.list(pid),
          typesApi.list(pid),
          projectsApi.list(),
        ])
        const msgMap: Record<number, MessageOption[]> = {}
        const metaMap: Record<number, SystemMessageMeta> = {}
        for (const c of compsRes.data) msgMap[c.id] = []
        for (const iface of ifacesRes.data) {
          const a = compsRes.data.find((c) => c.id === iface.component_a_id)
          const b = compsRes.data.find((c) => c.id === iface.component_b_id)
          const servicesRes = await servicesApi.list(pid, iface.id)
          for (const svc of servicesRes.data) {
            const messagesRes = await messagesApi.list(pid, iface.id, svc.id)
            for (const msg of messagesRes.data) {
              const paramsRes = await parametersApi.list(pid, iface.id, svc.id, msg.id)
              metaMap[msg.id] = {
                id: msg.id,
                senderId: msg.direction === 'A_TO_B' ? iface.component_a_id : iface.component_b_id,
                receiverId: msg.direction === 'A_TO_B' ? iface.component_b_id : iface.component_a_id,
                serviceName: svc.name,
                messageName: msg.name,
              }
              msgMap[iface.component_a_id].push({ id: msg.id, direction: msg.direction === 'A_TO_B' ? 'OUT' : 'IN', label: `${svc.name}/${b?.name ?? 'Peer'}/${msg.name}`, parameters: paramsRes.data })
              msgMap[iface.component_b_id].push({ id: msg.id, direction: msg.direction === 'B_TO_A' ? 'OUT' : 'IN', label: `${svc.name}/${a?.name ?? 'Peer'}/${msg.name}`, parameters: paramsRes.data })
            }
          }
        }
        const [scenariosRes, entriesRes] = await Promise.all([
          scenariosApi.list(pid),
          Promise.all(compsRes.data.map((c) => scenarioEntriesApi.list(pid, c.id))),
        ])
        if (cancelled) return
        const byOwner: Record<number, ScenarioDraft[]> = { [SYSTEM_OWNER]: [] }
        for (const c of compsRes.data) byOwner[c.id] = []
        const snapshots: Record<string, string> = {}
        for (const sc of scenariosRes.data) {
          const owner = sc.kind === 'SYSTEM' ? SYSTEM_OWNER : sc.component_id
          if (owner === null || !byOwner[owner]) continue
          const draft = scenarioFromDb(sc)
          byOwner[owner].push(draft)
          snapshots[draft.id] = scenarioSnapshot(draft, owner === SYSTEM_OWNER)
        }
        const entries: Record<number, ScenarioEntry[]> = {}
        compsRes.data.forEach((c, i) => { entries[c.id] = entriesRes[i].data })
        savedSnapshots.current = snapshots
        setScenariosByComponent(byOwner)
        setEntriesByComponent(entries)
        setSystemMeta(metaMap)
        setComponents(compsRes.data)
        setInterfaces(ifacesRes.data)
        setCustomTypes(typesRes.data)
        setMessagesByComponent(msgMap)
        setProjectName(projectsRes.data.find((project) => project.id === pid)?.name ?? `Proje ${pid}`)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [pid])

  // Esc açık çekmeceyi kapatır (açık bir modal varsa önce o kapanır)
  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) setDrawer(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  // Ajan günlüğü otomatik olarak en yeni kayda kayar
  useEffect(() => {
    if (!logAutoScroll || !agentDrawerOpen) return
    const el = logScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [agentEvents, logAutoScroll, agentDrawerOpen, logView])

  const toggleRecording = () => {
    recordingRef.current = !recordingRef.current
    setRecording(recordingRef.current)
  }

  // Otomatik kayıt: içeriği (ad + adımlar) son kaydedilenden farklı senaryolar debounce ile PATCH'lenir
  useEffect(() => {
    if (loading) return
    const dirty: { id: string; snapshot: string; system: boolean; scenario: ScenarioDraft }[] = []
    for (const [owner, list] of Object.entries(scenariosByComponent)) {
      const system = Number(owner) === SYSTEM_OWNER
      for (const sc of list) {
        const snapshot = scenarioSnapshot(sc, system)
        if (savedSnapshots.current[sc.id] !== snapshot) dirty.push({ id: sc.id, snapshot, system, scenario: sc })
      }
    }
    if (dirty.length === 0) return
    const timer = setTimeout(() => {
      setSaveState('saving')
      Promise.all(dirty.map(async (d) => {
        await scenariosApi.update(pid, d.scenario.dbId, { name: d.scenario.name, steps: d.scenario.steps.map((st) => stepToJson(st, d.system)) })
        savedSnapshots.current[d.id] = d.snapshot
      }))
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'))
    }, AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [scenariosByComponent, loading, pid])

  const activeComponents = useMemo(
    () => activeComponentIds.map((id) => componentById[id]).filter((comp): comp is Component => Boolean(comp)),
    [activeComponentIds, componentById],
  )

  const shownComponents = useMemo(
    () => visibleComponentIds.map((id) => componentById[id]).filter((comp): comp is Component => Boolean(comp)),
    [visibleComponentIds, componentById],
  )

  useEffect(() => {
    const existingIds = new Set(components.map((comp) => comp.id))
    setActiveComponentIds((prev) => prev.filter((id) => existingIds.has(id)))
    setVisibleComponentIds((prev) => prev.filter((id) => existingIds.has(id)))
  }, [components])

  useEffect(() => {
    return () => {
      agentClient?.disconnect()
    }
  }, [agentClient])

  const pushAgentEvent = (event: AgentEvent) => {
    if (recordingRef.current) {
      const seq = ++eventSeq.current
      setAgentEvents((prev) => [...prev, { ...event, seq }].slice(-LOG_LIMIT))
    }
    if (event.event === 'run.finished') {
      const payload = event.payload ?? {}
      const scenarioKey = typeof payload.scenarioKey === 'string' ? payload.scenarioKey : ''
      setRunningScenarioKey((prev) => (prev === scenarioKey ? null : prev))
      setActiveRunByScenario((prev) => {
        const next = { ...prev }
        if (scenarioKey) delete next[scenarioKey]
        return next
      })
      return
    }
    if (event.event !== 'run.step.result') return
    const payload = event.payload ?? {}
    const scenarioKey = typeof payload.scenarioKey === 'string' ? payload.scenarioKey : ''
    const stepId = typeof payload.stepId === 'string' ? payload.stepId : ''
    const status = payload.status === 'passed' ? 'passed' : 'failed'
    const paramStatusRaw = payload.paramStatus
    const paramStatus: Record<number, 'passed' | 'failed'> = {}
    if (paramStatusRaw && typeof paramStatusRaw === 'object') {
      for (const [k, v] of Object.entries(paramStatusRaw as Record<string, unknown>)) {
        const key = Number(k)
        if (!Number.isFinite(key)) continue
        paramStatus[key] = v === 'passed' ? 'passed' : 'failed'
      }
    }
    if (!scenarioKey || !stepId) return
    const values = payload.values && typeof payload.values === 'object' ? payload.values as Record<string, unknown> : undefined
    setStepStatus((prev) => ({ ...prev, [scenarioKey]: { ...(prev[scenarioKey] ?? {}), [stepId]: { status, paramStatus, values } } }))
  }

  const pushAgentLog = (event: string, payload?: Record<string, unknown>) => {
    pushAgentEvent({ event, ts: new Date().toISOString(), payload })
  }

  const connectAgent = async () => {
    try {
      setAgentState('connecting')
      pushAgentLog('ui.agent.connecting', { url: agentUrl })
      const next = new TestAgentClient(agentUrl, pushAgentEvent)
      next.connect()
      setAgentClient(next)
      for (let i = 0; i < 20; i += 1) {
        if (next.isConnected()) break
        await new Promise((r) => setTimeout(r, 100))
      }
      if (!next.isConnected()) throw new Error('WebSocket acilamadi')
      await next.command('agent.hello')
      await next.command('agent.health')
      setAgentState('connected')
      pushAgentLog('ui.agent.connected', { url: agentUrl })
    } catch (err) {
      setAgentState('disconnected')
      pushAgentLog('ui.agent.connect_failed', { message: err instanceof Error ? err.message : 'Baglanti hatasi' })
    }
  }

  const disconnectAgent = () => {
    agentClient?.disconnect()
    setAgentClient(null)
    setAgentState('disconnected')
    pushAgentLog('ui.agent.disconnected')
  }

  const peersByComponent = useMemo(() => {
    const map: Record<number, Component[]> = {}
      for (const selected of activeComponents) {
      const peerIds = new Set<number>()
      for (const iface of interfaces) {
        if (iface.component_a_id === selected.id) peerIds.add(iface.component_b_id)
        if (iface.component_b_id === selected.id) peerIds.add(iface.component_a_id)
      }
      map[selected.id] = components.filter((comp) => peerIds.has(comp.id))
    }
    return map
  }, [activeComponents, interfaces, components])

  const toggleActiveComponent = (componentId: number) => {
    setActiveComponentIds((prev) => {
      const isActive = prev.includes(componentId)
      if (isActive) {
        setVisibleComponentIds((prevVisible) => prevVisible.filter((id) => id !== componentId))
        return prev.filter((id) => id !== componentId)
      }
      setVisibleComponentIds((prevVisible) => (prevVisible.includes(componentId) ? prevVisible : [...prevVisible, componentId]))
      return [...prev, componentId]
    })
  }

  const toggleComponentVisibility = (componentId: number) => {
    if (!activeComponentIds.includes(componentId)) return
    setVisibleComponentIds((prev) => {
      if (prev.includes(componentId)) return prev.filter((id) => id !== componentId)
      return [...prev, componentId]
    })
  }

  const updateConfig = (primaryId: number, peerId: number, patch: Partial<LinkConfig>) => {
    const key = keyFor(primaryId, peerId)
    setConfigs((prev) => ({
      ...prev,
      [key]: {
        role: prev[key]?.role ?? 'SERVER',
        host: prev[key]?.host ?? '127.0.0.1',
        port: prev[key]?.port ?? '',
        ...patch,
      },
    }))
  }

  const isPeerPanelExpanded = (primaryId: number, peerId: number, disabled: boolean) => {
    const key = keyFor(primaryId, peerId)
    if (peerPanelExpanded[key] !== undefined) return peerPanelExpanded[key]
    return !disabled
  }

  const togglePeerPanel = (primaryId: number, peerId: number, disabled: boolean) => {
    if (disabled) return
    const key = keyFor(primaryId, peerId)
    setPeerPanelExpanded((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? true),
    }))
  }

  const togglePeerConnection = async (primaryId: number, peerId: number, disabled: boolean) => {
    if (disabled) return
    if (!agentClient || agentState !== 'connected') {
      pushAgentLog('ui.link.check.skipped', { reason: 'agent_not_connected', primaryId, peerId })
      return
    }
    const key = keyFor(primaryId, peerId)
    const current = linkConnections[key] ?? 'disconnected'
    if (current === 'connected') {
      setLinkConnections((prev) => ({ ...prev, [key]: 'disconnected' }))
      return
    }

    const cfg = configs[key] ?? { role: 'SERVER' as RuntimeRole, host: '127.0.0.1', port: '' }
    if (!cfg.port) {
      pushAgentLog('ui.link.check.failed', { reason: 'port_missing', primaryId, peerId })
      return
    }

    setLinkConnections((prev) => ({ ...prev, [key]: 'checking' }))
    try {
      const result = await agentClient.command<{ connected: boolean; reason?: string }>('link.check', {
        host: effectiveHost(cfg),
        port: Number(cfg.port),
        role: cfg.role,
      })
      if (!result.connected) {
        setLinkConnections((prev) => ({ ...prev, [key]: 'disconnected' }))
        pushAgentLog('ui.link.check.failed', {
          primaryId,
          peerId,
          host: effectiveHost(cfg),
          port: cfg.port,
          role: cfg.role,
          reason: result.reason ?? 'Baglanti dogrulanamadi',
        })
        return
      }
      setLinkConnections((prev) => ({ ...prev, [key]: 'connected' }))
      pushAgentLog('ui.link.check.ok', { primaryId, peerId, host: effectiveHost(cfg), port: cfg.port, role: cfg.role })
    } catch (err) {
      setLinkConnections((prev) => ({ ...prev, [key]: 'disconnected' }))
      pushAgentLog('ui.link.check.failed', {
        primaryId,
        peerId,
        host: effectiveHost(cfg),
        port: cfg.port,
        role: cfg.role,
        reason: err instanceof Error ? err.message : 'Baglanti dogrulanamadi',
      })
    }
  }

  const systemScenarios = scenariosByComponent[SYSTEM_OWNER] ?? []
  const totalScenarios = Object.values(scenariosByComponent).reduce((n, list) => n + list.length, 0)
  const componentName = (id: number) => componentById[id]?.name ?? `#${id}`
  const systemLabel = (m: SystemMessageMeta) => `${m.serviceName}: ${componentName(m.senderId)} → ${componentName(m.receiverId)} · ${m.messageName}`
  // Step row label: "Service/Message", unless the user renamed the step (auto titles from
  // older versions were "Svc/Peer/Msg" and "Svc: A → B · Msg")
  const stepLabel = (title: string, m: SystemMessageMeta | undefined) => {
    if (!m) return title
    const auto =
      title === 'Test Adimi' ||
      title === `${m.serviceName}/${m.messageName}` ||
      title === systemLabel(m) ||
      (title.startsWith(`${m.serviceName}/`) && title.endsWith(`/${m.messageName}`) && title.split('/').length === 3)
    return auto ? `${m.serviceName}/${m.messageName}` : title
  }
  const systemMessages = Object.values(systemMeta)

  // --- Ajan mesaj günlüğü: ham olaylardan senaryo adımı görünümünde satırlar
  const logEntries: LogEntry[] = []
  for (const evt of agentEvents) {
    const p = evt.payload ?? {}
    const runId = typeof p.runId === 'string' ? p.runId : ''
    const plan = runPlansRef.current[runId]
    const key = String(evt.seq)
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
    // Gönderen/alıcı mesajın tanımından; bilinmiyorsa yönden (IN: peer → bileşen)
    const ends = (messageId: number | undefined, fromReal: boolean) => {
      const m = messageId ? systemMeta[messageId] : undefined
      if (m) return { senderName: componentName(m.senderId), receiverName: componentName(m.receiverId) }
      const real = plan ? componentName(plan.componentId) : '?'
      const peer = str(p.linkId) && Number(p.linkId) ? componentName(Number(p.linkId)) : '?'
      return fromReal ? { senderName: real, receiverName: peer } : { senderName: peer, receiverName: real }
    }
    const names = (messageId: number | undefined) => {
      const m = messageId ? systemMeta[messageId] : undefined
      return m ? { serviceName: m.serviceName, messageName: m.messageName } : { serviceName: '', messageName: messageId ? `#${messageId}` : str(p.messageName) || 'mesaj' }
    }
    if (evt.event === 'run.started') {
      logEntries.push({ kind: 'run', key, ts: evt.ts, runId, phase: 'started', title: plan?.title ?? runId })
    } else if (evt.event === 'run.finished') {
      const status = p.status === 'completed' || p.status === 'stopped' ? p.status : 'failed'
      logEntries.push({ kind: 'run', key, ts: evt.ts, runId, phase: 'finished', title: plan?.title ?? runId, status, reason: str(p.reason) || undefined })
    } else if (evt.event === 'run.message.injected') {
      const step = plan?.steps[str(p.stepId)]
      const messageId = num(p.messageId) ?? step?.messageId
      logEntries.push({
        kind: 'message', key, ts: evt.ts, runId, direction: 'IN', ...names(messageId), ...ends(messageId, false),
        status: 'passed', params: step?.params ?? [], size: num(p.size),
      })
    } else if (evt.event === 'run.step.result' && p.direction === 'OUT') {
      const step = plan?.steps[str(p.stepId)]
      const messageId = step?.messageId
      const actual = p.values && typeof p.values === 'object' ? p.values as Record<string, unknown> : undefined
      logEntries.push({
        kind: 'message', key, ts: evt.ts, runId, direction: 'OUT', ...names(messageId), ...ends(messageId, true),
        status: p.status === 'passed' ? 'passed' : 'failed', params: step?.params ?? [], actual, size: num(p.size),
        missingReason: !actual && p.status !== 'passed' ? str(p.reason) || 'zaman aşımı' : undefined,
      })
    } else if (evt.event === 'run.link.handshake') {
      const view = (v: unknown) => {
        const o = v && typeof v === 'object' ? v as Record<string, unknown> : null
        return o ? { interfaceId: num(o.interfaceId) ?? 0, senderId: num(o.senderId) ?? 0, version: num(o.version) ?? 0, hash: str(o.hash) } : null
      }
      const statuses = ['ok', 'wrong_interface', 'wrong_component', 'version_mismatch', 'contract_mismatch', 'no_response'] as const
      const status = statuses.find((s) => s === p.status) ?? 'wrong_interface'
      logEntries.push({
        kind: 'handshake', key, ts: evt.ts, runId, interfaceName: str(p.interfaceName), status,
        expected: view(p.expected), peer: view(p.peer),
        componentLabel: (id) => (components.some((c) => c.id === id) ? `${componentName(id)}(${id})` : `bileşen #${id}`),
      })
    } else if (evt.event === 'run.message.observed') {
      const messageId = num(p.observedMessageId)
      const expected = num(p.expectedMessageId)
      const en = names(expected)
      logEntries.push({
        kind: 'message', key, ts: evt.ts, runId, direction: 'UNEXPECTED', ...names(messageId), ...ends(messageId, true),
        params: [], size: num(p.size), payloadHex: str(p.payloadHex),
        expectedLabel: expected ? (en.serviceName ? `${en.serviceName}/${en.messageName}` : en.messageName) : undefined,
      })
    }
  }
  const logQ = logQuery.trim().toLocaleLowerCase('tr')
  const shownLogEntries = logEntries.filter((e) => {
    if (logOnlyFailed) {
      const bad = e.kind === 'run' ? e.status === 'failed'
        : e.kind === 'handshake' ? e.status !== 'ok'
        : e.status === 'failed' || e.direction === 'UNEXPECTED'
      if (!bad) return false
    }
    if (!logQ) return true
    const text = e.kind === 'run' ? e.title
      : e.kind === 'handshake' ? `handshake ${e.interfaceName}`
      : `${e.serviceName}/${e.messageName} ${e.senderName} ${e.receiverName}`
    return text.toLocaleLowerCase('tr').includes(logQ)
  })
  const shownRawEvents = agentEvents.filter((e) => !logQ || `${e.event} ${JSON.stringify(e.payload ?? {})}`.toLocaleLowerCase('tr').includes(logQ))
  const logFailedCount = logEntries.filter((e) => (e.kind === 'message' && (e.status === 'failed' || e.direction === 'UNEXPECTED')) || (e.kind === 'handshake' && e.status !== 'ok')).length
  const messageParameters = (messageId: number) =>
    (messagesByComponent[systemMeta[messageId]?.senderId ?? -1] ?? []).find((m) => m.id === messageId)?.parameters ?? []

  /** Bir kartta listelenen senaryolar (giriş sırasıyla): kendi senaryoları + bağlı sistem senaryoları. */
  const cardScenarios = (componentId: number) => (entriesByComponent[componentId] ?? [])
    .map((entry) => {
      const own = (scenariosByComponent[componentId] ?? []).find((s) => s.dbId === entry.scenario_id)
      if (own) return { entry, scenario: own, system: false }
      const sys = systemScenarios.find((s) => s.dbId === entry.scenario_id)
      return sys ? { entry, scenario: sys, system: true } : null
    })
    .filter((x): x is { entry: ScenarioEntry; scenario: ScenarioDraft; system: boolean } => Boolean(x))

  const refreshEntries = async (componentId: number) => {
    const res = await scenarioEntriesApi.list(pid, componentId)
    setEntriesByComponent((prev) => ({ ...prev, [componentId]: res.data }))
  }

  /** Senaryoları DB'de oluşturup state'e ekler (owner = bileşen id'si ya da SYSTEM_OWNER). */
  const createScenarios = async (owner: number, items: { name: string; steps: StepDraft[] }[]) => {
    const system = owner === SYSTEM_OWNER
    const created: ScenarioDraft[] = []
    for (const item of items) {
      const res = await scenariosApi.create(pid, {
        kind: system ? 'SYSTEM' : 'COMPONENT',
        name: item.name,
        ...(system ? {} : { component_id: owner }),
        steps: item.steps.map((st) => stepToJson(st, system)),
      })
      const draft: ScenarioDraft = { ...scenarioFromDb(res.data), steps: item.steps }
      savedSnapshots.current[draft.id] = scenarioSnapshot(draft, system)
      created.push(draft)
    }
    setScenariosByComponent((prev) => ({ ...prev, [owner]: [...(prev[owner] ?? []), ...created] }))
    if (!system) await refreshEntries(owner)
  }

  const addScenario = async (owner: number) => {
    const count = (scenariosByComponent[owner] ?? []).length
    try {
      await createScenarios(owner, [{ name: `${owner === SYSTEM_OWNER ? 'Sistem senaryosu' : 'Senaryo'} ${count + 1}`, steps: [] }])
    } catch {
      window.alert('Senaryo oluşturulamadı.')
    }
  }

  /** Kütüphaneden: senaryoyu tamamen siler (eklendiği kartlardan da kalkar). */
  const deleteScenario = async (owner: number, scenarioId: string) => {
    const sc = (scenariosByComponent[owner] ?? []).find((x) => x.id === scenarioId)
    if (!sc) return
    const linkedCount = Object.values(entriesByComponent).flat().filter((e) => e.scenario_id === sc.dbId).length
    const note = linkedCount > 0 ? ` ${linkedCount} bileşen kartından da kaldırılacak.` : ''
    if (!window.confirm(`"${sc.name}" silinsin mi?${note}`)) return
    try {
      await scenariosApi.delete(pid, sc.dbId)
      setScenariosByComponent((prev) => ({ ...prev, [owner]: (prev[owner] ?? []).filter((x) => x.id !== scenarioId) }))
      setEntriesByComponent((prev) => Object.fromEntries(Object.entries(prev).map(([k, list]) => [k, list.filter((e) => e.scenario_id !== sc.dbId)])))
    } catch {
      window.alert('Senaryo silinemedi.')
    }
  }

  /** Karttan: yalnızca bağlantıyı kaldırır, senaryo kütüphanede kalır. */
  const unlinkScenario = async (componentId: number, scenarioId: string) => {
    const item = cardScenarios(componentId).find((x) => x.scenario.id === scenarioId)
    if (!item) return
    try {
      await scenarioEntriesApi.remove(pid, componentId, item.entry.id)
      setEntriesByComponent((prev) => ({ ...prev, [componentId]: (prev[componentId] ?? []).filter((e) => e.id !== item.entry.id) }))
    } catch {
      window.alert('Senaryo karttan kaldırılamadı.')
    }
  }

  /** Karta eklenebilecek senaryolar: bağlı olmayan sistem senaryoları + bileşenin bağlı olmayan kendi senaryoları. */
  const linkableScenarios = (componentId: number) => {
    const linked = new Set((entriesByComponent[componentId] ?? []).map((e) => e.scenario_id))
    return {
      system: systemScenarios.filter((x) => !linked.has(x.dbId)),
      own: (scenariosByComponent[componentId] ?? []).filter((x) => !linked.has(x.dbId)),
    }
  }

  const openLinkScenario = (componentId: number) => {
    const { system, own } = linkableScenarios(componentId)
    const first = own[0] ?? system[0]
    setLinkModal({ open: true, componentId, scenarioId: first ? first.id : '' })
  }

  const linkScenario = async () => {
    const { componentId, scenarioId } = linkModal
    if (componentId === null) return
    const { system, own } = linkableScenarios(componentId)
    const sc = [...own, ...system].find((x) => x.id === scenarioId)
    if (!sc) return
    try {
      await scenarioEntriesApi.link(pid, componentId, sc.dbId)
      await refreshEntries(componentId)
      setLinkModal({ open: false, componentId: null, scenarioId: '' })
    } catch {
      window.alert('Senaryo karta eklenemedi.')
    }
  }

  const toggleScenario = (componentId: number, scenarioId: string) => {
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id === scenarioId ? { ...s, collapsed: !s.collapsed } : s)),
    }))
  }

  const openAddStep = (componentId: number, scenarioId: string) => {
    if (componentId === SYSTEM_OWNER) {
      setStepMessageId(systemMessages[0] ? String(systemMessages[0].id) : '')
    } else {
      const opts = (messagesByComponent[componentId] ?? []).filter((m) => m.direction === 'OUT')
      setStepDirection('OUT')
      setStepMessageId(opts[0] ? String(opts[0].id) : '')
    }
    setAddStepModal({ open: true, componentId, scenarioId })
  }

  const addStep = () => {
    const compId = addStepModal.componentId
    const scenarioId = addStepModal.scenarioId
    if (compId === null || !scenarioId || !stepMessageId) return
    let step: StepDraft
    const toParams = (params: Parameter[]) => params.map((p) => ({ id: p.id, name: p.name, typeName: p.type_name, node: paramNode(p, customTypes), expanded: false, collectionKind: p.collection_kind }))
    if (compId === SYSTEM_OWNER) {
      const meta = systemMeta[Number(stepMessageId)]
      if (!meta) return
      step = { id: mkId('step'), title: systemLabel(meta), messageId: meta.id, expanded: false, direction: 'OUT', params: toParams(messageParameters(meta.id)) }
    } else {
      const msg = (messagesByComponent[compId] ?? []).find((m) => String(m.id) === stepMessageId)
      if (!msg) return
      step = { id: mkId('step'), title: msg.label, messageId: msg.id, expanded: false, direction: msg.direction, params: toParams(msg.parameters) }
    }
    setScenariosByComponent((prev) => ({
      ...prev,
      [compId]: (prev[compId] ?? []).map((s) => (s.id === scenarioId ? { ...s, steps: [...s.steps, step] } : s)),
    }))
    setAddStepModal({ open: false, componentId: null, scenarioId: null })
  }

  const removeStep = (componentId: number, scenarioId: string, stepId: string) => {
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id === scenarioId ? { ...s, steps: s.steps.filter((st) => st.id !== stepId) } : s)),
    }))
  }

  const resetScenarioStatus = (componentId: number, scenarioId: string) => {
    setStepStatus((prev) => {
      const next = { ...prev }
      delete next[`${componentId}:${scenarioId}`]
      return next
    })
  }

  const moveStep = (componentId: number, scenarioId: string, fromStepId: string, toStepId: string) => {
    if (fromStepId === toStepId) return
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => {
        if (s.id !== scenarioId) return s
        const fromIdx = s.steps.findIndex((x) => x.id === fromStepId)
        const toIdx = s.steps.findIndex((x) => x.id === toStepId)
        if (fromIdx < 0 || toIdx < 0) return s
        const next = [...s.steps]
        const [moved] = next.splice(fromIdx, 1)
        next.splice(toIdx, 0, moved)
        return { ...s, steps: next }
      }),
    }))
  }

  /** Kartta koşacak adımlar: bileşen senaryosunda doğrudan, sistem senaryosunda projekte edilmiş. */
  const plannedSteps = (componentId: number, scenario: ScenarioDraft, system: boolean) => scenario.steps.map((st) => {
    if (system) return { st, projected: projectSystemStep(st.messageId, componentId, activeComponentIds, systemMeta) }
    const peerId = peerOfMessage(st.messageId, componentId, systemMeta)
    const projected: ProjectedStep = peerId === undefined
      ? { runnable: false, reason: 'missing-message' }
      : { runnable: true, direction: st.direction, peerId }
    return { st, projected }
  })

  const toggleScenarioRun = async (componentId: number, scenarioId: string) => {
    const key = `${componentId}:${scenarioId}`
    if (!agentClient || agentState !== 'connected') {
      pushAgentLog('ui.run.start.failed', { componentId, scenarioId, reason: 'agent_not_connected' })
      window.alert('Önce yerel test ajanına bağlan.')
      return
    }
    if (runningScenarioKey === key) {
      const runId = activeRunByScenario[key]
      if (runId) {
        try {
          await agentClient.command('run.stop', { runId })
        } catch {
          // ignore stop errors
        }
      }
      setRunningScenarioKey(null)
      setActiveRunByScenario((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      return
    }

    const item = cardScenarios(componentId).find((x) => x.scenario.id === scenarioId)
    if (!item) return
    const planned = plannedSteps(componentId, item.scenario, item.system)
      .filter((x): x is { st: StepDraft; projected: Extract<ProjectedStep, { runnable: true }> } => x.projected.runnable)
    if (planned.length === 0) {
      window.alert('Bu bileşen için koşturulacak adım yok.')
      return
    }
    const peerIds = [...new Set(planned.map((x) => x.projected.peerId))]
    const activePeers = peerIds.filter((id) => activeComponentIds.includes(id))
    if (activePeers.length > 0) {
      window.alert(`${activePeers.map(componentName).join(', ')} aktif (gerçek) bileşen; ajan simüle edemez. Bu adımları kaldır ya da bileşeni pasif yap.`)
      return
    }
    const missingPorts = peerIds.filter((id) => !configs[keyFor(componentId, id)]?.port)
    if (missingPorts.length > 0) {
      window.alert(`Bağlantı ayarlarında port eksik: ${missingPorts.map(componentName).join(', ')}`)
      return
    }
    // Handshake için güncel versiyon/hash (editörde yapılan değişiklikler de girsin)
    let currentInterfaces = interfaces
    try {
      currentInterfaces = (await interfacesApi.list(pid)).data
      setInterfaces(currentInterfaces)
    } catch {
      // eldeki listeyle devam et
    }
    const links = peerIds.map((peerId) => {
      const cfg = configs[keyFor(componentId, peerId)]
      // Ajan, simüle ettiği peer adına handshake gönderir ve gerçek bileşeninkini bu bilgilerle kontrol eder
      const handshakes = currentInterfaces
        .filter((i) => (i.component_a_id === componentId && i.component_b_id === peerId) || (i.component_a_id === peerId && i.component_b_id === componentId))
        .map((i) => ({
          interfaceId: i.id, interfaceName: i.name, localId: peerId, remoteId: componentId,
          version: i.has_draft_changes ? 0 : i.latest_version ?? 0, hash: i.contract_hash.slice(0, 16),
        }))
      return { linkId: String(peerId), peerName: componentName(peerId), role: cfg.role, host: effectiveHost(cfg), port: Number(cfg.port), handshakes }
    })

    const options = messagesByComponent[componentId] ?? []
    const runtimeParamsOf = (st: StepDraft): StepParam[] => {
      if (st.params.length > 0) return st.params
      const resolved = options.find((m) => m.id === st.messageId)
      return (resolved?.parameters ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        typeName: p.type_name,
        node: paramNode(p, customTypes),
        expanded: false,
        collectionKind: p.collection_kind,
      }))
    }
    setRunningScenarioKey(key)
    setStepStatus((prev) => ({
      ...prev,
      [key]: Object.fromEntries(planned.map((x) => [x.st.id, { status: 'running', paramStatus: {} } as StepRunStatus])),
    }))
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setActiveRunByScenario((prev) => ({ ...prev, [key]: runId }))
    runPlansRef.current[runId] = {
      componentId,
      title: `${componentName(componentId)} · ${item.scenario.name}`,
      steps: Object.fromEntries(planned.map(({ st, projected }) => [
        st.id,
        { messageId: st.messageId, direction: projected.direction, peerId: projected.peerId, params: runtimeParamsOf(st) },
      ])),
    }
    try {
      pushAgentLog('ui.run.start.requested', { componentId, scenarioId, runId, scenarioKey: key, links: links.length })
      await agentClient.command('run.start', {
        runId,
        plan: {
          scenarioKey: key,
          typeAliases: customTypes.reduce<Record<string, string>>((acc, ct) => {
            if ((ct.kind === 'ENUM' || ct.kind === 'BITFIELD') && ct.base_type) {
              acc[ct.name] = ct.base_type
            }
            return acc
          }, {}),
          links,
          steps: planned.map(({ st, projected }) => {
            const resolved = options.find((m) => m.id === st.messageId)
            const runtimeParams = runtimeParamsOf(st)
            return {
              stepId: st.id,
              linkId: String(projected.peerId),
              direction: projected.direction,
              messageId: st.messageId,
              messageName: resolved?.label ?? st.title,
              params: runtimeParams.map((p) => ({
                id: p.id,
                name: p.name,
                typeName: p.typeName,
                wireType: (() => {
                  const ct = customTypes.find((t) => t.name === p.typeName)
                  if (!ct) return p.typeName
                  if (ct.kind === 'ENUM' || ct.kind === 'BITFIELD') return ct.base_type ?? 'uint8'
                  return p.typeName
                })(),
                enumValues: (() => {
                  const ct = customTypes.find((t) => t.name === p.typeName)
                  if (!ct || (ct.kind !== 'ENUM' && ct.kind !== 'BITFIELD')) return undefined
                  return ct.fields
                    .filter((f) => typeof f.int_value === 'number')
                    .reduce<Record<string, number>>((acc, f) => {
                      acc[f.name] = Number(f.int_value)
                      return acc
                    }, {})
                })(),
                collectionKind: p.collectionKind,
                node: p.node,
                value: nodeToPlain(p.node),
              })),
            }
          }),
        },
      })
    } catch (err) {
      setRunningScenarioKey(null)
      pushAgentLog('ui.run.start.failed', {
        componentId,
        scenarioId,
        runId,
        reason: err instanceof Error ? err.message : 'Run baslatilamadi',
      })
    }
  }

  const downloadJson = (data: unknown, fileName: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    URL.revokeObjectURL(url)
  }

  const exportScenarios = (component: Component, preferredFileName?: string) => {
    const scenarios = scenariosByComponent[component.id] ?? []
    const bundle: ScenarioBundle = {
      schemaVersion: '1.0',
      kind: 'idl-test-scenarios',
      component: {
        id: component.id,
        name: component.name,
      },
      exportedAt: new Date().toISOString(),
      scenarios: scenarios.map((s) => ({
        name: s.name,
        steps: s.steps.map((st) => stepToJson(st, false) as ScenarioBundleStep),
      })),
    }
    const defaultName = `${component.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'component'}-scenarios.idltest.json`
    downloadJson(bundle, preferredFileName ?? defaultName)
  }

  const exportSystemScenarios = () => {
    downloadJson({
      schemaVersion: '1.0',
      kind: 'idl-system-scenarios',
      project: { id: pid, name: projectName },
      exportedAt: new Date().toISOString(),
      scenarios: systemScenarios.map((s) => ({ name: s.name, steps: s.steps.map((st) => stepToJson(st, true)) })),
    }, `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'project'}-system.idltest.json`)
  }

  /** Dosyadaki senaryoları DB'ye ekler (mevcutların yanına; üzerine yazmaz). */
  const importBundle = async (owner: number, file: File | null, expectedKind: string) => {
    if (!file) return false
    try {
      const raw = JSON.parse(await file.text()) as { kind?: unknown; schemaVersion?: unknown; scenarios?: unknown }
      if (raw.kind !== expectedKind || raw.schemaVersion !== '1.0' || !Array.isArray(raw.scenarios)) {
        window.alert('Geçersiz senaryo dosyası biçimi.')
        return false
      }
      const items = raw.scenarios.map((scenario) => {
        const safe = (scenario ?? {}) as Partial<ScenarioBundleScenario>
        return { name: String(safe.name ?? 'Senaryo'), steps: stepsFromJson(safe.steps) }
      })
      await createScenarios(owner, items)
      return true
    } catch {
      window.alert('Dosya okunamadı, JSON geçersiz ya da senaryolar kaydedilemedi.')
      return false
    }
  }

  const importScenarios = async (component: Component, file: File | null) => {
    if (await importBundle(component.id, file, 'idl-test-scenarios') && file) {
      setImportedFileByComponent((prev) => ({ ...prev, [component.id]: file.name }))
    }
  }

  const updateValueNode = (node: ValueNode, path: string[], updater: (n: ValueNode) => ValueNode): ValueNode => {
    if (path.length === 0) return updater(node)
    const [head, ...rest] = path
    if (node.kind === 'struct') return { ...node, fields: node.fields.map((f) => (f.name === head ? { ...f, node: updateValueNode(f.node, rest, updater) } : f)) }
    if ((node.kind === 'array' || node.kind === 'list') && /^\d+$/.test(head)) {
      const idx = Number(head)
      return { ...node, items: node.items.map((it, i) => (i === idx ? updateValueNode(it, rest, updater) : it)) }
    }
    return node
  }

  const mutateParamNode = (componentId: number, scenarioId: string, stepId: string, paramId: number, path: string[], updater: (n: ValueNode) => ValueNode) => {
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id !== scenarioId ? s : {
        ...s,
        steps: s.steps.map((st) => (st.id !== stepId ? st : {
          ...st,
          params: st.params.map((p) => (p.id !== paramId ? p : { ...p, node: updateValueNode(p.node, path, updater) }),
          ),
        })),
      })),
    }))
  }

  const enumOptions = (typeName: string) => {
    const et = customTypes.find((t) => t.name === typeName && t.kind === 'ENUM')
    if (!et) return []
    return et.fields.map((f) => `${et.name}::${f.name}`)
  }
  /** ENUM alan adı → sayısal değer (gelen değeri karşılaştırmak / adını göstermek için). */
  const enumValueMap = (typeName: string): Record<string, number> | undefined => {
    const et = customTypes.find((t) => t.name === typeName && t.kind === 'ENUM')
    if (!et) return undefined
    return Object.fromEntries(et.fields.filter((f) => typeof f.int_value === 'number').map((f) => [f.name, Number(f.int_value)]))
  }

  const renderParamNode = (componentId: number, scenarioId: string, stepId: string, paramId: number, node: ValueNode, path: string[] = [], withHeader = true, readOnly = false, received?: { root: unknown }): JSX.Element => {
    if (node.kind === 'primitive') {
      const enums = enumOptions(node.typeName)
      const got = received ? valueAt(received.root, path) : undefined
      return (
        <span className="inline-flex items-center gap-1">
          <span className="text-ink-mute">=</span>
          {enums.length > 0 ? (
            <select
              value={node.value}
              disabled={readOnly}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className={valueCls}
            >
              {enums.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          ) : (
            <input
              value={node.value}
              disabled={readOnly}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className={`${valueCls} w-36`}
            />
          )}
          {received && renderReceived(node, got)}
        </span>
      )
    }
    if (node.kind === 'struct') {
      return (
        <div className="space-y-1">
          {withHeader && <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, expanded: !node.expanded }))} className={treeToggle}>
            {node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />} <span className={typeCls}>{node.typeName}</span>
          </button>}
          {node.expanded && (
            <div className="pl-4 space-y-1 border-l border-edge ml-1.5">
              {node.fields.map((f) => (
                <div key={f.name} className="text-[11px] text-ink">
                  {f.node.kind === 'primitive' ? (
                    <>
                      <span className={`${typeCls} mr-1`}>{f.typeName}</span>
                      <span className="font-mono">{f.name}</span> {renderParamNode(componentId, scenarioId, stepId, paramId, f.node, [...path, f.name], false, readOnly, received)}
                    </>
                  ) : (
                    <div className="space-y-1">
                      <button
                        onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, [...path, f.name], (n) => ((n.kind === 'struct' || n.kind === 'array' || n.kind === 'list') ? { ...n, expanded: !n.expanded } : n))}
                        className={treeToggle}
                      >
                        {('expanded' in f.node && f.node.expanded) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span className={typeCls}>{f.typeName}</span>
                        <span className="font-mono">{f.name}</span>
                      </button>
                      {'expanded' in f.node && f.node.expanded && (
                        <div className="pl-4">
                          {renderParamNode(componentId, scenarioId, stepId, paramId, f.node, [...path, f.name], false, readOnly, received)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )
    }
    return (
      <div className="space-y-1">
        {withHeader && <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, expanded: !node.expanded }))} className={treeToggle}>
          {node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>}
        {received && renderReceivedLength(node.items.length, valueAt(received.root, path))}
        {node.expanded && (
          <div className="pl-4 space-y-1 border-l border-edge ml-1.5">
            {node.items.map((item, idx) => (
              <div key={idx} className="text-[11px] text-ink"><span className="font-mono text-ink-mute">[{idx}]</span> {renderParamNode(componentId, scenarioId, stepId, paramId, item, [...path, String(idx)], true, readOnly, received)}</div>
            ))}
            {node.kind === 'list' && !readOnly && (
              <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, items: [...node.items, baseNode(node.typeName, customTypes)] }))} className="flex items-center gap-1 text-[11px] font-medium text-ink-mute hover:text-brand-focus transition-colors">
                <Plus size={11} /> Eleman ekle
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  /** OUT adımı koşturulduysa parametrenin gelen değeri (ajanın çözdüğü); yoksa undefined. */
  const receivedOf = (out: boolean, status: StepRunStatus | undefined) => (p: StepParam) =>
    out && status?.values && String(p.id) in status.values ? { root: status.values[String(p.id)] } : undefined

  /** Beklenen değerin yanında gelen değer: aynıysa yeşil, farklıysa kırmızı. */
  const renderReceived = (node: Extract<ValueNode, { kind: 'primitive' }>, got: unknown) => {
    if (got === undefined) return <span className="text-[10px] text-rose-600" title="Gelen mesajda bu alan yok">← yok</span>
    const enumValues = enumValueMap(node.typeName)
    const ok = looseEqual(node.value, got, enumValues)
    const name = enumValues && typeof got === 'number' ? Object.entries(enumValues).find(([, v]) => v === got)?.[0] : undefined
    return (
      <span
        className={`inline-flex items-center h-6 px-1.5 rounded text-[11px] font-mono border ${ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}
        title={ok ? 'Gelen değer beklenenle aynı' : 'Gelen değer beklenenden farklı'}
      >
        ← {name ? `${name} (${formatValue(got)})` : formatValue(got)}
      </span>
    )
  }

  const renderReceivedLength = (expectedCount: number, got: unknown) => {
    if (!Array.isArray(got) || got.length === expectedCount) return null
    return <p className="text-[10px] text-rose-600">Gelen {got.length} eleman, beklenen {expectedCount}{got.length > expectedCount && ` — fazlası: ${formatValue(got.slice(expectedCount))}`}</p>
  }

  const renderStepParams = (owner: number, scenarioId: string, st: StepDraft, out: boolean, readOnly: boolean, status: StepRunStatus | undefined) => {
    const received = receivedOf(out, status)
    return (
    <div className="ml-[42px] mr-2 mb-1.5 pl-3 border-l border-edge space-y-1 py-0.5">
      {st.params.length === 0 && <p className="text-[11px] text-ink-mute">Parametre yok.</p>}
      {st.params.map((p) => (
        <div key={p.id} className="text-xs text-ink">
          {out && (
            <span
              className={`inline-block mr-2 h-3 w-1 rounded-full align-middle ${status?.paramStatus[p.id] === 'passed' ? 'bg-emerald-500' : status?.paramStatus[p.id] === 'failed' ? 'bg-rose-500' : 'bg-edge'}`}
            />
          )}
          {p.collectionKind === null ? (
            p.node.kind === 'primitive' ? (
              <>
                <span className={`${typeCls} mr-1`}>{p.typeName}</span>
                <span className="font-mono">{p.name}</span> {renderParamNode(owner, scenarioId, st.id, p.id, p.node, [], false, readOnly, received(p))}
              </>
            ) : (
              <div className="space-y-1 inline-block align-top">
                <button
                  onClick={() => mutateParamNode(owner, scenarioId, st.id, p.id, [], (n) => (n.kind === 'struct' ? { ...n, expanded: !n.expanded } : n))}
                  className={`${treeToggle} text-xs`}
                >
                  {p.node.kind === 'struct' && p.node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span className={typeCls}>{p.typeName}</span>
                  <span className="font-mono">{p.name}</span>
                </button>
                {p.node.kind === 'struct' && p.node.expanded && (
                  <div className="pl-4 border-l border-edge ml-1.5">
                    <div className="space-y-1">
                      {p.node.fields.map((f) => (
                        <div key={f.name} className="text-[11px] text-ink">
                          {f.node.kind === 'primitive' ? (
                            <>
                              <span className={`${typeCls} mr-1`}>{f.typeName}</span>
                              <span className="font-mono">{f.name}</span> {renderParamNode(owner, scenarioId, st.id, p.id, f.node, [f.name], false, readOnly, received(p))}
                            </>
                          ) : (
                            <div className="space-y-1">
                              <button
                                onClick={() => mutateParamNode(owner, scenarioId, st.id, p.id, [f.name], (n) => ((n.kind === 'struct' || n.kind === 'array' || n.kind === 'list') ? { ...n, expanded: !n.expanded } : n))}
                                className={treeToggle}
                              >
                                {('expanded' in f.node && f.node.expanded) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                <span className={typeCls}>{f.typeName}</span>
                                <span className="font-mono">{f.name}</span>
                              </button>
                              {'expanded' in f.node && f.node.expanded && (
                                <div className="pl-4">
                                  {renderParamNode(owner, scenarioId, st.id, p.id, f.node, [f.name], false, readOnly, received(p))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-1 inline-block align-top">
              <button
                onClick={() => mutateParamNode(owner, scenarioId, st.id, p.id, [], (n) => ((n.kind === 'array' || n.kind === 'list' || n.kind === 'struct') ? { ...n, expanded: !n.expanded } : n))}
                className={`${treeToggle} text-xs`}
              >
                {(p.node.kind === 'array' || p.node.kind === 'list' || p.node.kind === 'struct') && p.node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span className={typeCls}>{p.collectionKind === 'list' ? `list<${p.typeName}>` : `${p.typeName}[${(p.node.kind === 'array' ? p.node.items.length : 0)}]`}</span>
                <span className="font-mono">{p.name}</span>
              </button>
              {(p.node.kind === 'array' || p.node.kind === 'list' || p.node.kind === 'struct') && p.node.expanded && (
                <div className="pl-4">
                  {renderParamNode(owner, scenarioId, st.id, p.id, p.node, [], false, readOnly, received(p))}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
  }

  /**
   * Senaryo bloğu. `owner` adımların düzenlendiği yer (bileşen id'si ya da SYSTEM_OWNER),
   * `cardId` senaryonun koşturulduğu bileşen kartı (sistem panelinde null).
   * Karta bağlı sistem senaryosu salt-okunurdur; adımları kartın gözünden projekte edilir.
   */
  const renderScenario = (owner: number, cardId: number | null, s: ScenarioDraft) => {
    const system = owner === SYSTEM_OWNER
    const readOnly = system && cardId !== null
    const runKey = cardId !== null ? `${cardId}:${s.id}` : ''
    const running = cardId !== null && runningScenarioKey === runKey
    const statuses = cardId !== null ? stepStatus[runKey] ?? {} : {}
    const planned = cardId !== null ? plannedSteps(cardId, s, system) : s.steps.map((st) => ({ st, projected: null as ProjectedStep | null }))
    const runnableCount = planned.filter((x) => x.projected?.runnable).length
    const skippedCount = readOnly ? planned.length - runnableCount : 0
    const skippedShown = showSkipped[runKey] ?? false
    const visible = planned.filter((x) => !readOnly || x.projected?.runnable || skippedShown)
    const inLibrary = cardId === null
    // Kütüphanede senaryolar varsayılan kapalı; kartta bağlı sistem senaryosu kart bazında açılıp kapanır
    const collapsed = inLibrary ? libCollapsed[s.id] ?? true : readOnly ? linkedCollapsed[runKey] ?? false : s.collapsed
    const onToggleCollapse = () => (inLibrary
      ? setLibCollapsed((prev) => ({ ...prev, [s.id]: !collapsed }))
      : readOnly
        ? setLinkedCollapsed((prev) => ({ ...prev, [runKey]: !collapsed }))
        : toggleScenario(owner, s.id))
    const onCardCount = inLibrary ? Object.values(entriesByComponent).flat().filter((e) => e.scenario_id === s.dbId).length : 0
    return (
      <div key={s.id} className={`rounded-lg border bg-white ${running ? 'border-emerald-400/60 shadow-[0_0_0_3px_rgba(16,185,129,0.12)]' : 'border-edge'}`}>
        <div className={`group px-2.5 h-10 flex items-center justify-between gap-2 bg-canvas/60 rounded-t-lg ${collapsed ? 'rounded-b-lg' : 'border-b border-edge'}`}>
          <button onClick={onToggleCollapse} className="flex items-center gap-1.5 min-w-0">
            {collapsed ? <ChevronRight size={13} className="text-ink-mute" /> : <ChevronDown size={13} className="text-ink-mute" />}
            {readOnly && (
              <span className="flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border bg-violet-50 text-violet-700 border-violet-200" title="Sistem senaryosu — Senaryolar panelinden düzenlenir">
                <Workflow size={10} /> Sistem
              </span>
            )}
            <span className="text-sm font-semibold text-ink truncate">{s.name}</span>
            <span className="text-[11px] text-ink-mute flex-shrink-0">
              {readOnly ? `${runnableCount}/${s.steps.length} adım` : `${s.steps.length} adım`}
            </span>
            {inLibrary && (
              <span
                className={`flex-shrink-0 text-[10px] font-medium px-1.5 py-px rounded border ${onCardCount > 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-edge bg-white text-ink-mute'}`}
                title={onCardCount > 0 ? `${onCardCount} bileşen kartına ekli` : 'Hiçbir karta ekli değil'}
              >
                {onCardCount > 0 ? (system ? `${onCardCount} kartta` : 'Kartta') : 'Kartta değil'}
              </span>
            )}
          </button>
          <div className="flex items-center gap-1 flex-shrink-0">
            {readOnly && skippedCount > 0 && (
              <button
                onClick={() => setShowSkipped((prev) => ({ ...prev, [runKey]: !skippedShown }))}
                className={iconBtn}
                title={skippedShown ? `Atlanan ${skippedCount} adımı gizle` : `Atlanan ${skippedCount} adımı göster`}
              >
                {skippedShown ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            )}
            {!readOnly && (
              <button onClick={() => setEditScenarioModal({ open: true, componentId: owner, scenarioId: s.id, name: s.name })} className={iconBtn} title="Senaryoyu düzenle"><Pencil size={13} /></button>
            )}
            {inLibrary ? (
              <button onClick={() => void deleteScenario(owner, s.id)} className={iconBtnDanger} title="Senaryoyu sil"><Trash2 size={13} /></button>
            ) : (
              <button onClick={() => void unlinkScenario(cardId, s.id)} className={iconBtnDanger} title="Karttan kaldır (senaryo kütüphanede kalır)"><Unlink size={13} /></button>
            )}
            {cardId !== null && (
              <>
                <span className="h-4 w-px bg-edge mx-0.5" />
                <button
                  onClick={() => resetScenarioStatus(cardId, s.id)}
                  className="h-7 w-7 rounded-full border border-edge bg-white text-ink-soft hover:text-ink hover:border-[#c9cdd6] flex items-center justify-center transition-colors"
                  title="Durumları sıfırla"
                >
                  <RotateCcw size={12} />
                </button>
                <button
                  onClick={() => void toggleScenarioRun(cardId, s.id)}
                  title={running ? 'Durdur' : 'Çalıştır'}
                  className={`h-7 w-7 rounded-full flex items-center justify-center text-white shadow-sm transition-colors ${running ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'}`}
                >
                  {running ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" className="ml-0.5" />}
                </button>
              </>
            )}
          </div>
        </div>
        {!collapsed && (
          <div className="p-2 space-y-0.5">
            {visible.length === 0 && (
              <p className="text-[11px] text-ink-mute px-1 py-1">
                {readOnly ? 'Bu bileşen için koşacak adım yok.' : 'Henüz adım yok.'}
              </p>
            )}
            {visible.map(({ st, projected }) => {
              const skipped = projected !== null && !projected.runnable
              const direction = projected?.runnable ? projected.direction : st.direction
              const out = direction === 'OUT'
              const status = statuses[st.id]
              const meta = st.messageId ? systemMeta[st.messageId] : undefined
              return (
                <div
                  key={st.id}
                  className={`rounded-md ${skipped ? 'opacity-50' : ''}`}
                  draggable={!readOnly}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', st.id)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(e) => {
                    if (readOnly) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                  }}
                  onDrop={(e) => {
                    if (readOnly) return
                    e.preventDefault()
                    moveStep(owner, s.id, e.dataTransfer.getData('text/plain'), st.id)
                  }}
                >
                  <div className="group w-full flex items-center gap-1.5 pl-1 pr-1.5 py-1.5 rounded-md hover:bg-canvas text-left transition-colors">
                    {readOnly
                      ? <span className="w-[13px] flex-shrink-0" />
                      : <GripVertical size={13} className="text-ink-mute/50 group-hover:text-ink-mute cursor-grab flex-shrink-0" />}
                    <span
                      className={`h-4 w-1 rounded-full flex-shrink-0 ${cardId === null || skipped || !out ? 'bg-transparent' : status?.status === 'passed' ? 'bg-emerald-500' : status?.status === 'failed' ? 'bg-rose-500' : 'bg-edge'}`}
                      title={cardId === null || skipped || !out ? undefined : status?.status === 'passed' ? 'Doğrulandı' : status?.status === 'failed' ? 'Hatalı' : 'Bekleniyor'}
                    />
                    <button
                      onClick={() => setScenariosByComponent((prev) => ({ ...prev, [owner]: (prev[owner] ?? []).map((x) => x.id === s.id ? { ...x, steps: x.steps.map((y) => y.id === st.id ? { ...y, expanded: !y.expanded } : y) } : x) }))}
                      className="flex items-center gap-1.5 flex-1 min-w-0"
                    >
                      {st.expanded ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" /> : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />}
                      {cardId === null && system ? null : skipped ? (
                        <span className="flex-shrink-0 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border bg-canvas text-ink-mute border-edge">Atlanır</span>
                      ) : (
                        <span
                          className={`flex-shrink-0 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border ${out ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-sky-50 text-sky-700 border-sky-200'}`}
                          title={out ? 'Bileşenden beklenen mesaj' : 'Bileşene gönderilen mesaj'}
                        >
                          {out ? 'Giden' : 'Gelen'}
                        </span>
                      )}
                      <span className="text-sm text-ink flex-1 text-left truncate" title={skipped && projected && !projected.runnable ? SKIP_REASON_TEXT[projected.reason] : undefined}>
                        {stepLabel(st.title, meta)}
                      </span>
                    </button>
                    {!readOnly && (
                      <>
                        <button
                          onClick={() => setEditStepModal({ open: true, componentId: owner, scenarioId: s.id, stepId: st.id, title: st.title })}
                          className={`${iconBtn} opacity-0 group-hover:opacity-100`}
                          title="Adımı düzenle"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          onClick={() => removeStep(owner, s.id, st.id)}
                          className={`${iconBtnDanger} opacity-0 group-hover:opacity-100`}
                          title="Adımı sil"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}
                    {meta && (
                      <span className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-ink-mute whitespace-nowrap" title="Gönderen → Alıcı">
                        {componentName(meta.senderId)} <ArrowRight size={10} /> {componentName(meta.receiverId)}
                      </span>
                    )}
                  </div>
                  {skipped && projected && !projected.runnable && (
                    <p className="ml-[42px] -mt-1 mb-1 text-[11px] text-ink-mute">{SKIP_REASON_TEXT[projected.reason]}</p>
                  )}
                  {st.expanded && renderStepParams(owner, s.id, st, cardId !== null && !skipped && out, readOnly, status)}
                </div>
              )
            })}
            {!readOnly && (
              <button onClick={() => openAddStep(owner, s.id)} className={`${dashedAdd} h-8 mt-1 text-xs font-medium`}>
                <Plus size={12} /> {system ? 'Mesaj adımı ekle' : 'Test adımı ekle'}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  if (loading) {
    return <div className="h-screen bg-canvas text-ink-soft text-sm flex items-center justify-center">Yükleniyor…</div>
  }

  const agentDot = agentState === 'connecting' ? 'bg-amber-400' : agentState === 'connected' ? 'bg-emerald-400' : 'bg-rose-400'
  const agentText = agentState === 'connected' ? 'Bağlı' : agentState === 'connecting' ? 'Bağlanıyor' : 'Bağlı değil'

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Üst bant — editörle aynı gradyan */}
      <header
        className="sticky top-0 z-30 flex items-center gap-4 h-14 px-4 flex-shrink-0 text-white
                   bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_55%,#22406e_100%)]"
      >
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-16 right-24 w-72 h-40 rounded-full bg-mint/20 blur-[70px]" />
        </div>
        <button
          onClick={() => navigate(`/projects/${pid}`)}
          title="Editöre dön"
          className="relative w-8 h-8 rounded-lg flex items-center justify-center bg-white/10
                     hover:bg-white/20 text-white/80 hover:text-white transition-colors"
        >
          <ArrowLeft size={16} />
        </button>
        <div className="relative"><Logo size="sm" to="/projects" /></div>
        <span className="relative h-5 w-px bg-white/20" />
        <nav className="relative flex items-center gap-1.5 text-sm min-w-0">
          <button onClick={() => navigate('/projects')} className="text-white/60 hover:text-white transition-colors">
            Projeler
          </button>
          <ChevronRight size={14} className="text-white/40 flex-shrink-0" />
          <button onClick={() => navigate(`/projects/${pid}`)} className="text-white/60 hover:text-white transition-colors truncate">
            {projectName}
          </button>
          <ChevronRight size={14} className="text-white/40 flex-shrink-0" />
          <span className="font-medium flex items-center gap-1.5"><FlaskConical size={14} className="text-mint" /> Test aracı</span>
        </nav>

        <div className="relative ml-auto flex items-center gap-2">
          {/* Sistem senaryoları */}
          <button
            onClick={() => toggleDrawer('library')}
            className={`${headBtn} ${libraryOpen ? 'bg-white/[0.2]' : ''}`}
            title="Tüm sistem ve bileşen senaryoları"
          >
            <Library size={14} className="text-white/70" />
            <span className="font-medium">Senaryolar</span>
            <span className="px-1.5 rounded-md bg-white/15 text-[11px] font-semibold">{totalScenarios}</span>
          </button>

          {/* Aktif bileşenler */}
          <div className="relative">
            <button
              onClick={() => setActiveComponentsPanelOpen((prev) => !prev)}
              className={headBtn}
            >
              <Cpu size={14} className="text-white/70" />
              <span className="font-medium">Aktif bileşenler</span>
              <span className="px-1.5 rounded-md bg-white/15 text-[11px] font-semibold">{activeComponentIds.length}/{components.length}</span>
              <ChevronDown size={13} className="text-white/60" />
            </button>
            {activeComponentsPanelOpen && (
              <div className={`${popover} w-72`}>
                <p className={sectionLabel}>Aktif bileşenler</p>
                <p className="mt-1 text-xs text-ink-soft">Bu sayfada test edilecek bileşenleri seç.</p>
                <div className="mt-3 rounded-lg border border-edge bg-canvas/60 max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                  {components.length === 0 && <p className="text-xs text-ink-mute px-2 py-1.5">Projede bileşen yok.</p>}
                  {components.map((component) => {
                    const active = activeComponentIds.includes(component.id)
                    return (
                      <label key={component.id} className="flex items-center gap-2.5 px-2 py-1.5 rounded-md text-sm text-ink hover:bg-white cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleActiveComponent(component.id)}
                          className="accent-brand w-3.5 h-3.5"
                        />
                        <Cpu size={13} className="text-ink-mute" />
                        <span className="flex-1 truncate">{component.name}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Yerel test ajanı */}
          <button
            onClick={() => toggleDrawer('agent')}
            className={`${headBtn} ${agentDrawerOpen ? 'bg-white/[0.2]' : ''}`}
            title={`${agentText} — bağlantı ve mesaj günlüğü`}
          >
            <span className={`h-2 w-2 rounded-full ${agentDot} ring-2 ring-white/20`} />
            <span className="font-medium">Yerel test ajanı</span>
            {logFailedCount > 0 && <span className="px-1.5 rounded-md bg-rose-500/80 text-[11px] font-semibold">{logFailedCount}</span>}
          </button>
        </div>
      </header>

      <div className="p-5">
        {/* Görünürlük çubuğu */}
        <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-ink flex items-center gap-2">
              Test senaryoları
              {saveState !== 'idle' && (
                <span className={`text-[11px] font-medium ${saveState === 'error' ? 'text-rose-600' : 'text-ink-mute'}`}>
                  {saveState === 'saving' ? 'Kaydediliyor…' : saveState === 'saved' ? 'Kaydedildi' : 'Kaydedilemedi'}
                </span>
              )}
            </h1>
            <p className="text-sm text-ink-soft">Senaryolar test edilen bileşenin bakış açısıyla koşar; karşı tarafları test ajanı simüle eder.</p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {components.map((component) => {
              const active = activeComponentIds.includes(component.id)
              const shown = visibleComponentIds.includes(component.id)
              return (
                <button
                  key={component.id}
                  onClick={() => toggleComponentVisibility(component.id)}
                  disabled={!active}
                  title={!active ? 'Önce aktif bileşenlere ekle' : shown ? 'Gizle' : 'Göster'}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${!active
                    ? 'border-edge bg-white/50 text-ink-mute/60 cursor-not-allowed'
                    : shown
                      ? 'border-brand-focus/40 bg-brand/[0.07] text-brand hover:bg-brand/[0.11]'
                      : 'border-edge bg-white text-ink-soft hover:text-ink hover:border-[#c9cdd6]'}`}
                >
                  {shown ? <Eye size={13} /> : <EyeOff size={13} />}
                  <span>{component.name}</span>
                </button>
              )
            })}
          </div>
        </div>

        {activeComponentIds.length === 0 ? (
          <EmptyCard title="Henüz aktif bileşen seçilmedi" text="Üst banttaki “Aktif bileşenler” menüsünden test edeceğin bileşeni seç." />
        ) : shownComponents.length === 0 ? (
          <EmptyCard title="Aktif bileşenler gizli" text="Sağ üstteki bileşen düğmelerinden görünür hale getirebilirsin." />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shownComponents.map((component) => {
              const peers = peersByComponent[component.id] ?? []
              const scenarios = cardScenarios(component.id)
              return (
                <section key={component.id} className="rounded-xl border border-edge bg-white shadow-[0_10px_30px_-24px_rgba(15,17,21,0.35)] h-[78vh] min-h-[620px] max-h-[880px] flex flex-col overflow-hidden">
                  {/* Kart başlığı */}
                  <div className={`flex items-center gap-2.5 px-4 h-12 flex-shrink-0 ${PANEL_TONE.brand.head}`}>
                    <span className={`${panelTile} ${PANEL_TONE.brand.tile}`}><Cpu size={13} /></span>
                    <span className={`${panelLabel} ${PANEL_TONE.brand.label}`}>Bileşen</span>
                    <span className="h-4 w-px bg-brand/20" />
                    <span className="text-sm font-semibold text-ink truncate">{component.name}</span>
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col gap-4 p-4">
                    {/* Bağlantılar */}
                    <div className="flex-shrink-0">
                      <p className={`${sectionLabel} mb-2`}>Bağlantı ayarları</p>
                      {peers.length === 0 ? (
                        <p className="text-xs text-ink-mute">Bu bileşenin arayüz kurduğu başka bileşen yok.</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2 items-start">
                          {peers.map((peer) => {
                            const key = keyFor(component.id, peer.id)
                            const cfg = configs[key] ?? { role: 'SERVER' as RuntimeRole, host: '127.0.0.1', port: '' }
                            const disabled = activeComponentIds.includes(peer.id)
                            const expanded = isPeerPanelExpanded(component.id, peer.id, disabled)
                            const connectionState = linkConnections[key] ?? 'disconnected'
                            const connected = connectionState === 'connected'
                            const statusClass = disabled
                              ? 'bg-ink-mute/40'
                              : connectionState === 'checking'
                                ? 'bg-amber-400'
                                : connected
                                  ? 'bg-emerald-500'
                                  : 'bg-rose-400'
                            return (
                              <div key={peer.id} className={`rounded-lg border p-2.5 space-y-2.5 h-fit ${disabled ? 'border-edge bg-canvas/60' : 'border-edge bg-canvas/40'}`}>
                                <div className="flex items-center justify-between gap-2">
                                  <button
                                    onClick={() => togglePeerPanel(component.id, peer.id, disabled)}
                                    disabled={disabled}
                                    title={disabled ? 'Bu bileşen de aktif — iki gerçek bileşen doğrudan haberleşir' : undefined}
                                    className="flex items-center gap-1.5 text-left min-w-0 disabled:cursor-not-allowed"
                                  >
                                    {expanded ? <ChevronDown size={13} className="text-ink-mute" /> : <ChevronRight size={13} className="text-ink-mute" />}
                                    <span className={`h-2 w-2 rounded-full flex-shrink-0 ${statusClass}`} />
                                    <span className={`text-sm font-medium truncate ${disabled ? 'text-ink-mute' : 'text-ink'}`}>{peer.name}</span>
                                    {disabled && <Lock size={11} className="text-ink-mute flex-shrink-0" />}
                                  </button>
                                  {disabled ? (
                                    <span className="text-[11px] text-ink-mute whitespace-nowrap flex-shrink-0">Doğrudan bağlı</span>
                                  ) : (
                                    <button
                                      onClick={() => void togglePeerConnection(component.id, peer.id, disabled)}
                                      className={`${connected ? btnOutlineSm : `${btnPrimary} h-7 px-2.5 text-xs`} whitespace-nowrap flex-shrink-0`}
                                    >
                                      {connectionState === 'checking' ? 'Kontrol ediliyor' : connected ? 'Bağlantıyı kes' : 'Bağlan'}
                                    </button>
                                  )}
                                </div>

                                {expanded && (
                                  <>
                                    <div className="grid grid-cols-2 gap-2">
                                      <label className="block">
                                        <span className={miniLabel} title={`${peer.name} simülatörünün rolü`}>Rol</span>
                                        <select
                                          value={cfg.role}
                                          disabled={disabled}
                                          onChange={(e) => updateConfig(component.id, peer.id, { role: e.target.value as RuntimeRole })}
                                          className={smallInput}
                                        >
                                          <option value="SERVER">SERVER</option>
                                          <option value="CLIENT">CLIENT</option>
                                        </select>
                                      </label>
                                      <label className="block">
                                        <span className={miniLabel}>Port</span>
                                        <input
                                          value={cfg.port}
                                          disabled={disabled}
                                          onChange={(e) => updateConfig(component.id, peer.id, { port: e.target.value.replace(/[^0-9]/g, '') })}
                                          className={`${smallInput} font-mono`}
                                          placeholder="9100"
                                        />
                                      </label>
                                      {cfg.role === 'CLIENT' && (
                                        <label className="block col-span-2">
                                          <span className={miniLabel}>Host</span>
                                          <input
                                            value={cfg.host}
                                            disabled={disabled}
                                            title={`${component.name} bileşeninin adresi`}
                                            onChange={(e) => updateConfig(component.id, peer.id, { host: e.target.value })}
                                            className={`${smallInput} font-mono`}
                                            placeholder="127.0.0.1"
                                          />
                                        </label>
                                      )}
                                    </div>
                                  </>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* Senaryolar */}
                    <div className="flex-1 min-h-0 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className={sectionLabel}>Senaryolar <span className="font-medium">· {scenarios.length}</span></p>
                        <button onClick={() => setDrawer('library')}className="text-[11px] font-medium text-brand hover:underline" title="Tüm senaryoları yönet">
                          Kütüphane
                        </button>
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto -mr-1 pr-1 space-y-2">
                        {scenarios.length === 0 && (
                          <p className="text-xs text-ink-mute px-1 py-1">Karta eklenmiş senaryo yok. Aşağıdan yeni senaryo oluştur ya da kütüphaneden ekle.</p>
                        )}
                        {scenarios.map(({ scenario, system }) => renderScenario(system ? SYSTEM_OWNER : component.id, component.id, scenario))}
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button onClick={() => void addScenario(component.id)} className={`${dashedAdd} h-9 flex-1 text-sm font-medium border-brand/25 text-brand bg-brand/[0.03]`}>
                          <Plus size={14} /> Yeni senaryo
                        </button>
                        {(() => {
                          const linkable = linkableScenarios(component.id)
                          const none = linkable.system.length + linkable.own.length === 0
                          return (
                            <button
                              onClick={() => openLinkScenario(component.id)}
                              disabled={none}
                              title={none ? 'Kütüphanede bu karta eklenebilecek senaryo yok' : 'Sistem senaryosu ya da bu bileşenin kartta olmayan bir senaryosunu ekle'}
                              className={`${dashedAdd} h-9 flex-1 text-sm font-medium border-violet-300/60 text-violet-700 bg-violet-50/40 disabled:opacity-40 disabled:cursor-not-allowed`}
                            >
                              <Link2 size={14} /> Kütüphaneden ekle
                            </button>
                          )
                        })()}
                      </div>
                    </div>
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>

      <Modal
        tone="light"
        open={addStepModal.open}
        onClose={() => setAddStepModal({ open: false, componentId: null, scenarioId: null })}
        title="Test adımı ekle"
      >
        <div className="space-y-5">
          <p className="text-sm text-ink-soft -mt-1">
            {addStepModal.componentId === SYSTEM_OWNER ? 'Sistem senaryosu' : components.find((c) => c.id === addStepModal.componentId)?.name ?? '-'}
            <span className="text-ink-mute"> · </span>
            {(scenariosByComponent[addStepModal.componentId ?? -1] ?? []).find((s) => s.id === addStepModal.scenarioId)?.name ?? '-'}
          </p>
          {addStepModal.componentId === SYSTEM_OWNER ? (
            <div>
              <label className={labelCls}>Mesaj</label>
              <select value={stepMessageId} onChange={(e) => setStepMessageId(e.target.value)} className={inputCls}>
                {systemMessages.map((m) => <option key={m.id} value={String(m.id)}>{systemLabel(m)}</option>)}
              </select>
              <p className="mt-2 text-xs text-ink-mute">Adımın yönü (Gelen/Giden) senaryo bir bileşen kartında koşturulurken o bileşenin gözünden belirlenir.</p>
            </div>
          ) : (<>
          <div>
            <label className={labelCls}>Yön</label>
            <div className={segmentGroup}>
              <button onClick={() => { setStepDirection('OUT'); const x = (messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === 'OUT'); setStepMessageId(x[0] ? String(x[0].id) : '') }} className={segment(stepDirection === 'OUT')}>Giden — bileşenden beklenir</button>
              <button onClick={() => { setStepDirection('IN'); const x = (messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === 'IN'); setStepMessageId(x[0] ? String(x[0].id) : '') }} className={segment(stepDirection === 'IN')}>Gelen — bileşene gönderilir</button>
            </div>
          </div>
          <div>
            <label className={labelCls}>Mesaj</label>
            <select value={stepMessageId} onChange={(e) => setStepMessageId(e.target.value)} className={inputCls}>
              {(messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === stepDirection).map((m) => <option key={m.id} value={String(m.id)}>{m.label}</option>)}
            </select>
          </div>
          </>)}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddStepModal({ open: false, componentId: null, scenarioId: null })} className={btnGhost}>İptal</button>
            <button onClick={addStep} className={btnPrimary}>Ekle</button>
          </div>
        </div>
      </Modal>


      {/* Senaryo kütüphanesi — sağdan açılan çekmece, kartların üstünde katman */}
      <aside
        aria-hidden={!libraryOpen}
        className={`fixed top-14 right-0 bottom-0 z-20 w-full max-w-[40rem] flex flex-col bg-white border-l border-edge
                    shadow-[-24px_0_48px_-28px_rgba(15,17,21,0.45)] transition-transform duration-200 ease-out
                    ${libraryOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'}`}
      >
        <div className={`flex items-center gap-2.5 px-4 h-12 flex-shrink-0 ${PANEL_TONE.violet.head}`}>
          <span className={`${panelTile} ${PANEL_TONE.violet.tile}`}><Library size={13} /></span>
          <span className={`${panelLabel} ${PANEL_TONE.violet.label}`}>Senaryolar</span>
          <span className="px-1.5 rounded-md bg-violet-500/10 text-violet-700 text-[11px] font-semibold">{totalScenarios}</span>
          <button onClick={() => setDrawer(null)} className={`${toolBtn} ml-auto`} title="Kapat (Esc)">
            <X size={14} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-edge flex-shrink-0">
          <div className={`${segmentGroup} flex-shrink-0 w-[232px]`}>
            {([['all', 'Tümü'], ['system', 'Sistem'], ['component', 'Bileşen']] as const).map(([key, label]) => (
              <button key={key} onClick={() => setLibFilter(key)} className={`${segment(libFilter === key)} px-3 whitespace-nowrap`}>{label}</button>
            ))}
          </div>
          <input
            value={libQuery}
            onChange={(e) => setLibQuery(e.target.value)}
            className={`${smallInput} flex-1`}
            placeholder="Senaryo ara…"
          />
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {[SYSTEM_OWNER, ...components.map((c) => c.id)]
            .filter((owner) => libFilter === 'all' || (libFilter === 'system') === (owner === SYSTEM_OWNER))
            .map((owner) => {
              const system = owner === SYSTEM_OWNER
              const component = system ? null : componentById[owner]
              const all = scenariosByComponent[owner] ?? []
              const q = libQuery.trim().toLocaleLowerCase('tr')
              const list = q ? all.filter((x) => x.name.toLocaleLowerCase('tr').includes(q)) : all
              if (q && list.length === 0) return null
              const closed = libGroupClosed[owner] ?? false
              const importId = `scenario-import-${owner}`
              return (
                <section key={owner} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setLibGroupClosed((prev) => ({ ...prev, [owner]: !closed }))}
                      className="flex items-center gap-1.5 min-w-0"
                    >
                      {closed ? <ChevronRight size={13} className="text-ink-mute" /> : <ChevronDown size={13} className="text-ink-mute" />}
                      {system ? <Workflow size={13} className="text-violet-600" /> : <Cpu size={13} className="text-brand" />}
                      <span className="text-sm font-semibold text-ink truncate">{system ? 'Sistem' : component?.name}</span>
                      <span className="text-[11px] text-ink-mute">· {all.length}</span>
                      {!system && activeComponentIds.includes(owner) && (
                        <span className="text-[10px] font-medium px-1.5 py-px rounded border border-brand-focus/30 bg-brand/[0.06] text-brand">Aktif</span>
                      )}
                    </button>
                    <div className="ml-auto flex items-center gap-1 flex-shrink-0">
                      {!system && importedFileByComponent[owner] && (
                        <span className="text-[11px] text-ink-mute font-mono truncate max-w-[9rem] mr-1" title={importedFileByComponent[owner]}>
                          {importedFileByComponent[owner]}
                        </span>
                      )}
                      <button onClick={() => document.getElementById(importId)?.click()} className={toolBtn} title="İçe aktar">
                        <Upload size={13} />
                      </button>
                      <input
                        id={importId}
                        type="file"
                        accept=".json,.idltest.json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0] ?? null
                          if (system) void importBundle(SYSTEM_OWNER, file, 'idl-system-scenarios')
                          else if (component) void importScenarios(component, file)
                          e.currentTarget.value = ''
                        }}
                      />
                      <button
                        onClick={() => { if (system) exportSystemScenarios(); else if (component) exportScenarios(component) }}
                        disabled={all.length === 0}
                        className={toolBtn}
                        title="Dışa aktar"
                      >
                        <Download size={13} />
                      </button>
                      {!system && component && importedFileByComponent[owner] && (
                        <button
                          onClick={() => exportScenarios(component, importedFileByComponent[owner])}
                          className={`${toolBtn} w-auto px-2 text-[11px] font-medium`}
                          title="İçe aktarılan dosyanın adıyla kaydet"
                        >
                          Kaydet
                        </button>
                      )}
                      <button
                        onClick={() => void addScenario(owner)}
                        disabled={system && systemMessages.length === 0}
                        className={toolBtn}
                        title={system ? (systemMessages.length === 0 ? 'Projede henüz mesaj tanımlı değil' : 'Yeni sistem senaryosu') : 'Yeni bileşen senaryosu (karta da eklenir)'}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                  {!closed && (
                    <div className="space-y-2 pl-1">
                      {system && all.length === 0 && (
                        <p className="text-xs text-ink-mute">Bileşenler arası mesaj akışı, ör. sistemin açılış akışı. Bileşen kartına eklenince o bileşenin gözünden koşturulur.</p>
                      )}
                      {!system && all.length === 0 && <p className="text-xs text-ink-mute">Bu bileşen için senaryo yok.</p>}
                      {list.map((sc) => renderScenario(owner, null, sc))}
                    </div>
                  )}
                </section>
              )
            })}
        </div>
      </aside>

      {/* Yerel test ajanı — bağlantı + mesaj günlüğü, sağdan açılan çekmece */}
      <aside
        aria-hidden={!agentDrawerOpen}
        className={`fixed top-14 right-0 bottom-0 z-20 w-full max-w-[40rem] flex flex-col bg-white border-l border-edge
                    shadow-[-24px_0_48px_-28px_rgba(15,17,21,0.45)] transition-transform duration-200 ease-out
                    ${agentDrawerOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'}`}
      >
        <div className={`flex items-center gap-2.5 px-4 h-12 flex-shrink-0 ${PANEL_TONE.teal.head}`}>
          <span className={`${panelTile} ${PANEL_TONE.teal.tile}`}><Activity size={13} /></span>
          <span className={`${panelLabel} ${PANEL_TONE.teal.label}`}>Yerel test ajanı</span>
          <span className="flex items-center gap-1.5 text-xs text-ink-soft">
            <span className={`h-2 w-2 rounded-full ${agentDot}`} /> {agentText}
          </span>
          <button onClick={() => setDrawer(null)} className={`${toolBtn} ml-auto`} title="Kapat (Esc)">
            <X size={14} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-edge flex-shrink-0">
          <input
            value={agentUrl}
            onChange={(e) => setAgentUrl(e.target.value)}
            disabled={agentState !== 'disconnected'}
            className={`${smallInput} flex-1 font-mono`}
            placeholder="ws://127.0.0.1:8787"
          />
          {agentState === 'connected' ? (
            <button onClick={disconnectAgent} className={`${btnOutlineSm} h-8`}>Bağlantıyı kes</button>
          ) : (
            <button onClick={() => void connectAgent()} disabled={agentState === 'connecting'} className={`${btnPrimary} h-8 px-3 text-xs`}>Bağlan</button>
          )}
        </div>
        <div className="flex items-center gap-2 px-4 py-2 border-b border-edge flex-shrink-0">
          <button
            onClick={toggleRecording}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors flex-shrink-0 ${recording
              ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
              : 'border-edge bg-white text-ink-soft hover:text-ink'}`}
            title={recording ? 'Kaydı duraklat (yeni olaylar listeye eklenmez)' : 'Kayda devam et'}
          >
            {recording
              ? <><span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" /> Kaydediliyor</>
              : <><Pause size={12} /> Duraklatıldı</>}
          </button>
          <div className={`${segmentGroup} flex-shrink-0 w-[184px]`}>
            {([['messages', 'Mesajlar'], ['events', 'Tüm olaylar']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setLogView(k)} className={`${segment(logView === k)} px-2.5 whitespace-nowrap`}>{label}</button>
            ))}
          </div>
          <input
            value={logQuery}
            onChange={(e) => setLogQuery(e.target.value)}
            className={`${smallInput} flex-1 min-w-0`}
            placeholder={logView === 'messages' ? 'Mesaj / bileşen ara…' : 'Olay ara…'}
          />
          {logView === 'messages' && (
            <button
              onClick={() => setLogOnlyFailed((v) => !v)}
              className={`${toolBtn} ${logOnlyFailed ? '!text-rose-600 !border-rose-300 bg-rose-50' : ''}`}
              title="Yalnızca hatalı ve beklenmeyen mesajlar"
            >
              <TriangleAlert size={13} />
            </button>
          )}
          <button
            onClick={() => setLogAutoScroll((v) => !v)}
            className={`${toolBtn} ${logAutoScroll ? '!text-brand-focus !border-brand-focus/40 bg-brand-focus/[0.06]' : ''}`}
            title="En yeni kayda otomatik kaydır"
          >
            <ArrowDownToLine size={13} />
          </button>
          <button
            onClick={() => downloadJson(agentEvents.map(({ seq: _seq, ...e }) => e), `agent-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)}
            disabled={agentEvents.length === 0}
            className={toolBtn}
            title="Günlüğü dışa aktar (JSON)"
          >
            <Download size={13} />
          </button>
          <button
            onClick={() => setAgentEvents([])}
            disabled={agentEvents.length === 0}
            className={`${toolBtn} hover:!text-rose-600 hover:!border-rose-300`}
            title="Günlüğü temizle"
          >
            <Trash2 size={13} />
          </button>
        </div>
        <div ref={logScrollRef} className="flex-1 overflow-y-auto px-3 py-2">
          {logView === 'messages' ? (
            shownLogEntries.length === 0 ? (
              <p className="text-xs text-ink-mute px-1 py-2">
                {logEntries.length === 0 ? 'Henüz mesaj yok. Bir senaryo koşturunca giden ve gelen mesajlar burada görünür.' : 'Süzgece uyan kayıt yok.'}
              </p>
            ) : (
              <MessageLog entries={shownLogEntries} />
            )
          ) : shownRawEvents.length === 0 ? (
            <p className="text-xs text-ink-mute px-1 py-2">Henüz kayıt yok.</p>
          ) : (
            <div className="space-y-1.5 px-1">
              {shownRawEvents.map((evt) => (
                <div key={evt.seq} className="text-[11px] text-ink">
                  <span className="text-ink-mute mr-1.5 font-mono">{new Date(evt.ts).toLocaleTimeString()}</span>
                  <span className="font-medium font-mono text-brand-focus">{evt.event}</span>
                  {evt.payload && Object.keys(evt.payload).length > 0 && (
                    <pre className="mt-0.5 text-[10px] text-ink-soft whitespace-pre-wrap break-words font-mono">{JSON.stringify(evt.payload)}</pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="px-4 py-1.5 border-t border-edge text-[10px] text-ink-mute flex-shrink-0">
          {agentEvents.length} / {LOG_LIMIT} olay{!recording && ' · kayıt duraklatıldı'}
        </div>
      </aside>

      <Modal
        tone="light"
        open={linkModal.open}
        onClose={() => setLinkModal({ open: false, componentId: null, scenarioId: '' })}
        title="Kütüphaneden ekle"
      >
        {(() => {
          const compId = linkModal.componentId ?? -1
          const { system, own } = linkableScenarios(compId)
          const selectedOwn = own.find((x) => x.id === linkModal.scenarioId)
          const selectedSystem = system.find((x) => x.id === linkModal.scenarioId)
          const preview = selectedSystem ? plannedSteps(compId, selectedSystem, true) : []
          const runnable = preview.filter((x) => x.projected.runnable).length
          return (
            <div className="space-y-5">
              <p className="text-sm text-ink-soft -mt-1">{componentName(compId)}</p>
              {system.length + own.length === 0 ? (
                <p className="text-sm text-ink-mute">Eklenebilecek senaryo yok; hepsi bu kartta.</p>
              ) : (
                <div>
                  <label className={labelCls}>Senaryo</label>
                  <select
                    value={linkModal.scenarioId}
                    onChange={(e) => setLinkModal((prev) => ({ ...prev, scenarioId: e.target.value }))}
                    className={inputCls}
                  >
                    {own.length > 0 && (
                      <optgroup label={`${componentName(compId)} senaryoları`}>
                        {own.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
                      </optgroup>
                    )}
                    {system.length > 0 && (
                      <optgroup label="Sistem senaryoları">
                        {system.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                  {selectedSystem && (
                    <p className="mt-2 text-xs text-ink-mute">
                      Şu anki aktif bileşenlere göre {preview.length} adımdan {runnable} tanesi bu bileşen için koşturulur.
                      Senaryo bağlı kalır; kütüphanedeki değişiklikler bu karta da yansır.
                    </p>
                  )}
                  {selectedOwn && (
                    <p className="mt-2 text-xs text-ink-mute">{selectedOwn.steps.length} adımlık bileşen senaryosu karta geri eklenir.</p>
                  )}
                </div>
              )}
              <div className="flex gap-2 justify-end">
                <button onClick={() => setLinkModal({ open: false, componentId: null, scenarioId: '' })} className={btnGhost}>İptal</button>
                <button onClick={() => void linkScenario()} disabled={!selectedOwn && !selectedSystem} className={btnPrimary}>Ekle</button>
              </div>
            </div>
          )
        })()}
      </Modal>

      <Modal
        tone="light"
        open={editScenarioModal.open}
        onClose={() => setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })}
        title="Senaryoyu düzenle"
      >
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Senaryo adı</label>
            <input autoFocus value={editScenarioModal.name} onChange={(e) => setEditScenarioModal((p) => ({ ...p, name: e.target.value }))} className={inputCls} />
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })} className={btnGhost}>İptal</button>
            <button onClick={() => {
              if (editScenarioModal.componentId === null || !editScenarioModal.scenarioId) return
              setScenariosByComponent((prev) => ({
                ...prev,
                [editScenarioModal.componentId!]: (prev[editScenarioModal.componentId!] ?? []).map((s) => s.id === editScenarioModal.scenarioId ? { ...s, name: editScenarioModal.name || 'Senaryo' } : s),
              }))
              setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })
            }} className={btnPrimary}>Kaydet</button>
          </div>
        </div>
      </Modal>

      <Modal
        tone="light"
        open={editStepModal.open}
        onClose={() => setEditStepModal({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })}
        title="Test adımını düzenle"
      >
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Adım başlığı</label>
            <input autoFocus value={editStepModal.title} onChange={(e) => setEditStepModal((p) => ({ ...p, title: e.target.value }))} className={inputCls} />
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditStepModal({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })} className={btnGhost}>İptal</button>
            <button onClick={() => {
              if (editStepModal.componentId === null || !editStepModal.scenarioId || !editStepModal.stepId) return
              setScenariosByComponent((prev) => ({
                ...prev,
                [editStepModal.componentId!]: (prev[editStepModal.componentId!] ?? []).map((s) => (
                  s.id === editStepModal.scenarioId
                    ? { ...s, steps: s.steps.map((st) => (st.id === editStepModal.stepId ? { ...st, title: editStepModal.title || 'Test Adimi' } : st)) }
                    : s
                )),
              }))
              setEditStepModal({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })
            }} className={btnPrimary}>Kaydet</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function EmptyCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-xl border border-edge bg-white px-6 py-10 flex flex-col items-center text-center">
      <span className="w-12 h-12 rounded-2xl bg-brand/[0.07] text-brand flex items-center justify-center">
        <FlaskConical size={20} />
      </span>
      <p className="mt-4 text-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-soft max-w-sm">{text}</p>
    </div>
  )
}

/* Sayfaya özel küçük sınıflar (ortak olanlar components/ui/styles.ts'te) */
const headBtn =
  'flex items-center gap-2 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/[0.16] border border-white/10 ' +
  'text-xs text-white transition-colors'
const popover =
  'absolute right-0 top-10 z-40 rounded-xl border border-edge bg-white p-4 text-ink ' +
  'shadow-[0_24px_48px_-20px_rgba(15,17,21,0.35)]'
const smallInput =
  'w-full h-8 bg-white border border-edge rounded-md px-2 text-xs text-ink placeholder-ink-mute ' +
  'focus:outline-none focus:border-brand-focus focus:ring-2 focus:ring-brand-focus/15 transition disabled:opacity-50 disabled:bg-canvas'
const valueCls =
  'h-6 bg-white border border-edge rounded px-1.5 text-[11px] font-mono text-ink ' +
  'focus:outline-none focus:border-brand-focus focus:ring-2 focus:ring-brand-focus/15 transition'
const miniLabel = 'block text-[11px] font-medium text-ink-soft mb-1'
const typeCls = 'font-mono text-brand-focus'
const treeToggle = 'flex items-center gap-1 text-[11px] text-ink hover:text-brand-focus transition-colors'
const toolBtn =
  'h-7 w-7 rounded-md border border-edge bg-white text-ink-soft hover:text-brand-focus hover:border-brand-focus/40 ' +
  'flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
const btnOutlineSm =
  'inline-flex items-center justify-center h-7 px-2.5 rounded-lg border border-edge bg-white text-xs font-medium ' +
  'text-ink-soft hover:text-ink hover:border-[#c9cdd6] transition disabled:opacity-40 disabled:cursor-not-allowed'
