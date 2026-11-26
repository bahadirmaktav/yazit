import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, ChevronDown, ChevronRight, Cpu, Download, Eye, EyeOff, FlaskConical, GripVertical, Lock, Pencil, Play, Plus,
  RotateCcw, Square, Trash2, Upload,
} from 'lucide-react'
import { componentsApi, interfacesApi, messagesApi, parametersApi, projectsApi, servicesApi, typesApi } from '../api/client'
import type { Component, CustomType, Interface, Parameter } from '../api/types'
import { TestAgentClient, type AgentEvent } from '../api/testAgentClient'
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
  direction: StepDirection
  status?: 'idle' | 'running' | 'passed' | 'failed'
  paramStatus?: Record<number, 'passed' | 'failed'>
}
type ScenarioDraft = { id: string; name: string; steps: StepDraft[]; collapsed: boolean }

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
  const [scenariosByComponent, setScenariosByComponent] = useState<Record<number, ScenarioDraft[]>>({})
  const [addStepModal, setAddStepModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null }>({ open: false, componentId: null, scenarioId: null })
  const [editScenarioModal, setEditScenarioModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null; name: string }>({ open: false, componentId: null, scenarioId: null, name: '' })
  const [editStepModal, setEditStepModal] = useState<{ open: boolean; componentId: number | null; scenarioId: string | null; stepId: string | null; title: string }>({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })
  const [stepDirection, setStepDirection] = useState<StepDirection>('OUT')
  const [stepMessageId, setStepMessageId] = useState('')
  const [runningScenarioKey, setRunningScenarioKey] = useState<string | null>(null)
  const [importedFileByComponent, setImportedFileByComponent] = useState<Record<number, string>>({})
  const [agentUrl, setAgentUrl] = useState('ws://127.0.0.1:8787')
  const [agentState, setAgentState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected')
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([])
  const [agentPanelOpen, setAgentPanelOpen] = useState(false)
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
        for (const c of compsRes.data) msgMap[c.id] = []
        for (const iface of ifacesRes.data) {
          const a = compsRes.data.find((c) => c.id === iface.component_a_id)
          const b = compsRes.data.find((c) => c.id === iface.component_b_id)
          const servicesRes = await servicesApi.list(pid, iface.id)
          for (const svc of servicesRes.data) {
            const messagesRes = await messagesApi.list(pid, iface.id, svc.id)
            for (const msg of messagesRes.data) {
              const paramsRes = await parametersApi.list(pid, iface.id, svc.id, msg.id)
              msgMap[iface.component_a_id].push({ id: msg.id, direction: msg.direction === 'A_TO_B' ? 'OUT' : 'IN', label: `${svc.name}/${b?.name ?? 'Peer'}/${msg.name}`, parameters: paramsRes.data })
              msgMap[iface.component_b_id].push({ id: msg.id, direction: msg.direction === 'B_TO_A' ? 'OUT' : 'IN', label: `${svc.name}/${a?.name ?? 'Peer'}/${msg.name}`, parameters: paramsRes.data })
            }
          }
        }
        if (cancelled) return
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

  useEffect(() => {
    setScenariosByComponent((prev) => {
      const next = { ...prev }
      for (const comp of components) {
        if (!next[comp.id]) next[comp.id] = [{ id: mkId('scn'), name: 'Senaryo 1', steps: [], collapsed: false }]
      }
      return next
    })
  }, [components])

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
    setAgentEvents((prev) => [event, ...prev].slice(0, 20))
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
    const [compIdRaw, scenarioId] = scenarioKey.split(':')
    const compId = Number(compIdRaw)
    if (!compId || !scenarioId || !stepId) return
    setScenariosByComponent((prev) => ({
      ...prev,
      [compId]: (prev[compId] ?? []).map((s) => (s.id !== scenarioId ? s : {
        ...s,
        steps: s.steps.map((st) => (st.id === stepId ? { ...st, status, paramStatus } : st)),
      })),
    }))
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

  const addScenario = (componentId: number) => {
    setScenariosByComponent((prev) => {
      const cur = prev[componentId] ?? []
      return { ...prev, [componentId]: [...cur, { id: mkId('scn'), name: `Senaryo ${cur.length + 1}`, steps: [], collapsed: false }] }
    })
  }

  const removeScenario = (componentId: number, scenarioId: string) => {
    setScenariosByComponent((prev) => {
      const cur = (prev[componentId] ?? []).filter((s) => s.id !== scenarioId)
      return { ...prev, [componentId]: cur.length ? cur : [{ id: mkId('scn'), name: 'Senaryo 1', steps: [], collapsed: false }] }
    })
  }

  const toggleScenario = (componentId: number, scenarioId: string) => {
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id === scenarioId ? { ...s, collapsed: !s.collapsed } : s)),
    }))
  }

  const openAddStep = (componentId: number, scenarioId: string) => {
    const opts = (messagesByComponent[componentId] ?? []).filter((m) => m.direction === 'OUT')
    setStepDirection('OUT')
    setStepMessageId(opts[0] ? String(opts[0].id) : '')
    setAddStepModal({ open: true, componentId, scenarioId })
  }

  const addStep = () => {
    const compId = addStepModal.componentId
    const scenarioId = addStepModal.scenarioId
    if (!compId || !scenarioId || !stepMessageId) return
    const msg = (messagesByComponent[compId] ?? []).find((m) => String(m.id) === stepMessageId)
    if (!msg) return
    const step: StepDraft = {
      id: mkId('step'),
      title: msg.label,
      messageId: msg.id,
      expanded: false,
      direction: msg.direction,
      params: msg.parameters.map((p) => ({ id: p.id, name: p.name, typeName: p.type_name, node: paramNode(p, customTypes), expanded: false, collectionKind: p.collection_kind })),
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
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id !== scenarioId ? s : {
        ...s,
        steps: s.steps.map((st) => ({ ...st, status: 'idle', paramStatus: {} })),
      })),
    }))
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

  const toggleScenarioRun = async (componentId: number, scenarioId: string) => {
    const key = `${componentId}:${scenarioId}`
    if (!agentClient || agentState !== 'connected') {
      pushAgentLog('ui.run.start.failed', { componentId, scenarioId, reason: 'agent_not_connected' })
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

    const scenario = (scenariosByComponent[componentId] ?? []).find((s) => s.id === scenarioId)
    if (!scenario) return
    const options = messagesByComponent[componentId] ?? []
    const resolveMessageId = (step: StepDraft) => {
      if (step.messageId && step.messageId > 0) return step.messageId
      const matched = options.find((m) => m.label === step.title && m.direction === step.direction)
      return matched?.id
    }
    const resolveMessageOption = (step: StepDraft) => {
      const resolvedId = resolveMessageId(step)
      if (resolvedId && resolvedId > 0) {
        const byId = options.find((m) => m.id === resolvedId && m.direction === step.direction)
        if (byId) return byId
      }
      return options.find((m) => m.label === step.title && m.direction === step.direction)
    }
    setRunningScenarioKey(key)
    setScenariosByComponent((prev) => ({
      ...prev,
      [componentId]: (prev[componentId] ?? []).map((s) => (s.id !== scenarioId ? s : {
        ...s,
        steps: s.steps.map((st) => ({ ...st, status: 'running', paramStatus: {} })),
      })),
    }))
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setActiveRunByScenario((prev) => ({ ...prev, [key]: runId }))
    try {
      pushAgentLog('ui.run.start.requested', { componentId, scenarioId, runId, scenarioKey: key })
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
          steps: scenario.steps.map((st) => {
            const resolved = resolveMessageOption(st)
            const runtimeParams = st.params.length > 0
              ? st.params
              : (resolved?.parameters ?? []).map((p) => ({
                id: p.id,
                name: p.name,
                typeName: p.type_name,
                node: paramNode(p, customTypes),
                expanded: false,
                collectionKind: p.collection_kind,
              }))
            return {
              stepId: st.id,
              direction: st.direction,
              messageId: resolveMessageId(st) ?? resolved?.id,
              messageName: st.title,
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
          link: (() => {
            const peers = peersByComponent[componentId] ?? []
            const withPort = peers
              .map((peer) => ({ peer, key: keyFor(componentId, peer.id), cfg: configs[keyFor(componentId, peer.id)] }))
              .filter((x) => x.cfg?.port)
            const preferred = withPort.find((x) => (linkConnections[x.key] ?? 'disconnected') === 'connected') ?? withPort[0]
            if (!preferred || !preferred.cfg) return null
            return {
              peerName: preferred.peer.name,
              role: preferred.cfg.role,
              host: effectiveHost(preferred.cfg),
              port: Number(preferred.cfg.port),
            }
          })(),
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
        steps: s.steps.map((st) => ({
          title: st.title,
          messageId: st.messageId,
          direction: st.direction,
          params: st.params.map((p) => ({
            id: p.id,
            name: p.name,
            typeName: p.typeName,
            collectionKind: p.collectionKind,
            node: p.node,
          })),
        })),
      })),
    }
    const data = JSON.stringify(bundle, null, 2)
    const blob = new Blob([data], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const defaultName = `${component.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'component'}-scenarios.idltest.json`
    a.href = url
    a.download = preferredFileName ?? defaultName
    a.click()
    URL.revokeObjectURL(url)
  }

  const importScenarios = async (component: Component, file: File | null) => {
    if (!file) return
    try {
      const raw = JSON.parse(await file.text()) as Partial<ScenarioBundle>
      if (raw.kind !== 'idl-test-scenarios' || raw.schemaVersion !== '1.0' || !Array.isArray(raw.scenarios)) {
        window.alert('Geçersiz senaryo dosyası biçimi.')
        return
      }
      const importedScenarios: ScenarioDraft[] = raw.scenarios.map((scenario) => {
        const safeScenario = scenario as Partial<ScenarioBundleScenario>
        const stepsRaw = Array.isArray(safeScenario.steps) ? safeScenario.steps : []
        return {
          id: mkId('scn'),
          name: String(safeScenario.name ?? 'Senaryo'),
          collapsed: false,
          steps: stepsRaw.map((step) => {
            const safeStep = step as Partial<ScenarioBundleStep>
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
          }),
        }
      })
      setScenariosByComponent((prev) => ({
        ...prev,
        [component.id]: importedScenarios.length > 0 ? importedScenarios : [{ id: mkId('scn'), name: 'Senaryo 1', steps: [], collapsed: false }],
      }))
      setImportedFileByComponent((prev) => ({ ...prev, [component.id]: file.name }))
    } catch {
      window.alert('Dosya okunamadı ya da JSON geçersiz.')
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

  const renderParamNode = (componentId: number, scenarioId: string, stepId: string, paramId: number, node: ValueNode, path: string[] = [], withHeader = true): JSX.Element => {
    if (node.kind === 'primitive') {
      const enums = enumOptions(node.typeName)
      return (
        <span className="inline-flex items-center gap-1">
          <span className="text-ink-mute">=</span>
          {enums.length > 0 ? (
            <select
              value={node.value}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className={valueCls}
            >
              {enums.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          ) : (
            <input
              value={node.value}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className={`${valueCls} w-36`}
            />
          )}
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
                      <span className="font-mono">{f.name}</span> {renderParamNode(componentId, scenarioId, stepId, paramId, f.node, [...path, f.name], false)}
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
                          {renderParamNode(componentId, scenarioId, stepId, paramId, f.node, [...path, f.name], false)}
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
        {node.expanded && (
          <div className="pl-4 space-y-1 border-l border-edge ml-1.5">
            {node.items.map((item, idx) => (
              <div key={idx} className="text-[11px] text-ink"><span className="font-mono text-ink-mute">[{idx}]</span> {renderParamNode(componentId, scenarioId, stepId, paramId, item, [...path, String(idx)], true)}</div>
            ))}
            {node.kind === 'list' && (
              <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, items: [...node.items, baseNode(node.typeName, customTypes)] }))} className="flex items-center gap-1 text-[11px] font-medium text-ink-mute hover:text-brand-focus transition-colors">
                <Plus size={11} /> Eleman ekle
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
        className="relative z-30 flex items-center gap-4 h-14 px-4 flex-shrink-0 text-white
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
        <div className="relative"><Logo size="sm" /></div>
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
          <div className="relative">
            <button onClick={() => setAgentPanelOpen((prev) => !prev)} className={headBtn} title={agentText}>
              <span className={`h-2 w-2 rounded-full ${agentDot} ring-2 ring-white/20`} />
              <span className="font-medium">Yerel test ajanı</span>
              <ChevronDown size={13} className="text-white/60" />
            </button>
            {agentPanelOpen && (
              <div className={`${popover} w-[30rem]`}>
                <div className="flex items-center justify-between">
                  <p className={sectionLabel}>Yerel test ajanı</p>
                  <span className="flex items-center gap-1.5 text-xs text-ink-soft">
                    <span className={`h-2 w-2 rounded-full ${agentDot}`} /> {agentText}
                  </span>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <input
                    value={agentUrl}
                    onChange={(e) => setAgentUrl(e.target.value)}
                    className={`${smallInput} flex-1 font-mono`}
                    placeholder="ws://127.0.0.1:8787"
                  />
                  {agentState === 'connected' ? (
                    <button onClick={disconnectAgent} className={btnOutlineSm}>Bağlantıyı kes</button>
                  ) : (
                    <button onClick={() => void connectAgent()} className={`${btnPrimary} h-8 px-3 text-xs`}>Bağlan</button>
                  )}
                </div>
                <p className={`${sectionLabel} mt-4 mb-1.5`}>Olay günlüğü</p>
                <div className="rounded-lg border border-edge bg-canvas/60 h-44 overflow-y-auto px-3 py-2 space-y-1.5">
                  {agentEvents.length === 0 ? (
                    <p className="text-xs text-ink-mute">Henüz kayıt yok.</p>
                  ) : (
                    agentEvents.map((evt, idx) => (
                      <div key={`${evt.ts}-${evt.event}-${idx}`} className="text-[11px] text-ink">
                        <span className="text-ink-mute mr-1.5 font-mono">{new Date(evt.ts).toLocaleTimeString()}</span>
                        <span className="font-medium font-mono text-brand-focus">{evt.event}</span>
                        {evt.payload && Object.keys(evt.payload).length > 0 && (
                          <pre className="mt-0.5 text-[10px] text-ink-soft whitespace-pre-wrap break-words font-mono">{JSON.stringify(evt.payload)}</pre>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="p-5">
        {/* Görünürlük çubuğu */}
        <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-ink">Test senaryoları</h1>
            <p className="text-sm text-ink-soft">Senaryolar test edilen bileşenin bakış açısıyla yazılır; karşı tarafı test ajanı simüle eder.</p>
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
              const scenarios = scenariosByComponent[component.id] ?? []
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
                        <div className="space-y-2">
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
                                    <span className="text-[11px] text-ink-mute">Aktif bileşen — doğrudan bağlı</span>
                                  ) : (
                                    <button
                                      onClick={() => void togglePeerConnection(component.id, peer.id, disabled)}
                                      className={connected ? btnOutlineSm : `${btnPrimary} h-7 px-2.5 text-xs`}
                                    >
                                      {connectionState === 'checking' ? 'Kontrol ediliyor' : connected ? 'Bağlantıyı kes' : 'Bağlan'}
                                    </button>
                                  )}
                                </div>

                                {expanded && (
                                  <>
                                    <div className="grid grid-cols-[112px_1fr_96px] gap-2">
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
                                      {cfg.role === 'SERVER' ? (
                                        <div className="flex items-end pb-1.5">
                                          <p className="text-[11px] leading-snug text-ink-mute">
                                            {peer.name} simülatörü bu makinede tüm ağ arayüzlerinde dinler
                                          </p>
                                        </div>
                                      ) : (
                                        <label className="block">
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
                        <div className="flex items-center gap-1">
                          {importedFileByComponent[component.id] && (
                            <span className="text-[11px] text-ink-mute font-mono truncate max-w-[10rem] mr-1" title={importedFileByComponent[component.id]}>
                              {importedFileByComponent[component.id]}
                            </span>
                          )}
                          <button
                            onClick={() => document.getElementById(`scenario-import-${component.id}`)?.click()}
                            className={toolBtn}
                            title="Senaryoları içe aktar"
                          >
                            <Upload size={13} />
                          </button>
                          <input
                            id={`scenario-import-${component.id}`}
                            type="file"
                            accept=".json,.idltest.json"
                            className="hidden"
                            onChange={(e) => {
                              void importScenarios(component, e.target.files?.[0] ?? null)
                              e.currentTarget.value = ''
                            }}
                          />
                          <button
                            onClick={() => exportScenarios(component)}
                            disabled={scenarios.length === 0}
                            className={toolBtn}
                            title="Senaryoları dışa aktar"
                          >
                            <Download size={13} />
                          </button>
                          {importedFileByComponent[component.id] && (
                            <button
                              onClick={() => exportScenarios(component, importedFileByComponent[component.id])}
                              className={`${toolBtn} w-auto px-2 text-[11px] font-medium`}
                              title="İçe aktarılan dosyanın adıyla kaydet"
                            >
                              Kaydet
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto -mr-1 pr-1 space-y-2">
                        {scenarios.length === 0 && (
                          <p className="text-xs text-ink-mute px-1 py-1">Henüz senaryo yok. Aşağıdan bir senaryo ekle.</p>
                        )}
                        {scenarios.map((s) => {
                          const running = runningScenarioKey === `${component.id}:${s.id}`
                          return (
                          <div key={s.id} className={`rounded-lg border bg-white ${running ? 'border-emerald-400/60 shadow-[0_0_0_3px_rgba(16,185,129,0.12)]' : 'border-edge'}`}>
                            <div className={`group px-2.5 h-10 flex items-center justify-between gap-2 bg-canvas/60 rounded-t-lg ${s.collapsed ? 'rounded-b-lg' : 'border-b border-edge'}`}>
                              <button onClick={() => toggleScenario(component.id, s.id)} className="flex items-center gap-1.5 min-w-0">
                                {s.collapsed ? <ChevronRight size={13} className="text-ink-mute" /> : <ChevronDown size={13} className="text-ink-mute" />}
                                <span className="text-sm font-semibold text-ink truncate">{s.name}</span>
                                <span className="text-[11px] text-ink-mute flex-shrink-0">{s.steps.length} adım</span>
                              </button>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                <button onClick={() => setEditScenarioModal({ open: true, componentId: component.id, scenarioId: s.id, name: s.name })} className={iconBtn} title="Senaryoyu düzenle"><Pencil size={13} /></button>
                                <button onClick={() => removeScenario(component.id, s.id)} className={iconBtnDanger} title="Senaryoyu sil"><Trash2 size={13} /></button>
                                <span className="h-4 w-px bg-edge mx-0.5" />
                                <button
                                  onClick={() => resetScenarioStatus(component.id, s.id)}
                                  className="h-7 w-7 rounded-full border border-edge bg-white text-ink-soft hover:text-ink hover:border-[#c9cdd6] flex items-center justify-center transition-colors"
                                  title="Durumları sıfırla"
                                >
                                  <RotateCcw size={12} />
                                </button>
                                <button
                                  onClick={() => void toggleScenarioRun(component.id, s.id)}
                                  title={running ? 'Durdur' : 'Çalıştır'}
                                  className={`h-7 w-7 rounded-full flex items-center justify-center text-white shadow-sm transition-colors ${running ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'}`}
                                >
                                  {running ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" className="ml-0.5" />}
                                </button>
                              </div>
                            </div>
                            {!s.collapsed && (
                              <div className="p-2 space-y-0.5">
                                {s.steps.map((st) => {
                                  const out = st.direction === 'OUT'
                                  return (
                                  <div
                                    key={st.id}
                                    className="rounded-md"
                                    draggable
                                    onDragStart={(e) => {
                                      e.dataTransfer.setData('text/plain', st.id)
                                      e.dataTransfer.effectAllowed = 'move'
                                    }}
                                    onDragOver={(e) => {
                                      e.preventDefault()
                                      e.dataTransfer.dropEffect = 'move'
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault()
                                      const fromStepId = e.dataTransfer.getData('text/plain')
                                      moveStep(component.id, s.id, fromStepId, st.id)
                                    }}
                                  >
                                    <div className="group w-full flex items-center gap-1.5 pl-1 pr-1.5 py-1.5 rounded-md hover:bg-canvas text-left transition-colors">
                                      <GripVertical size={13} className="text-ink-mute/50 group-hover:text-ink-mute cursor-grab flex-shrink-0" />
                                      <span
                                        className={`h-4 w-1 rounded-full flex-shrink-0 ${!out ? 'bg-transparent' : st.status === 'passed' ? 'bg-emerald-500' : st.status === 'failed' ? 'bg-rose-500' : 'bg-edge'}`}
                                        title={!out ? undefined : st.status === 'passed' ? 'Doğrulandı' : st.status === 'failed' ? 'Hatalı' : 'Bekleniyor'}
                                      />
                                      <button
                                        onClick={() => setScenariosByComponent((prev) => ({ ...prev, [component.id]: (prev[component.id] ?? []).map((x) => x.id === s.id ? { ...x, steps: x.steps.map((y) => y.id === st.id ? { ...y, expanded: !y.expanded } : y) } : x) }))}
                                        className="flex items-center gap-1.5 flex-1 min-w-0"
                                      >
                                        {st.expanded ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" /> : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />}
                                        <span
                                          className={`flex-shrink-0 px-1.5 py-px rounded text-[10px] font-semibold uppercase tracking-wide border ${out ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-sky-50 text-sky-700 border-sky-200'}`}
                                          title={out ? 'Bileşenden beklenen mesaj' : 'Bileşene gönderilen mesaj'}
                                        >
                                          {out ? 'Giden' : 'Gelen'}
                                        </span>
                                        <span className="text-sm text-ink flex-1 text-left truncate">{st.title}</span>
                                      </button>
                                      <button
                                        onClick={() => setEditStepModal({ open: true, componentId: component.id, scenarioId: s.id, stepId: st.id, title: st.title })}
                                        className={`${iconBtn} opacity-0 group-hover:opacity-100`}
                                        title="Adımı düzenle"
                                      >
                                        <Pencil size={12} />
                                      </button>
                                      <button
                                        onClick={() => removeStep(component.id, s.id, st.id)}
                                        className={`${iconBtnDanger} opacity-0 group-hover:opacity-100`}
                                        title="Adımı sil"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                    {st.expanded && (
                                      <div className="ml-[42px] mr-2 mb-1.5 pl-3 border-l border-edge space-y-1 py-0.5">
                                        {st.params.length === 0 && <p className="text-[11px] text-ink-mute">Parametre yok.</p>}
                                        {st.params.map((p) => (
                                          <div key={p.id} className="text-xs text-ink">
                                            {out && (
                                              <span
                                                className={`inline-block mr-2 h-3 w-1 rounded-full align-middle ${st.paramStatus?.[p.id] === 'passed' ? 'bg-emerald-500' : st.paramStatus?.[p.id] === 'failed' ? 'bg-rose-500' : 'bg-edge'}`}
                                              />
                                            )}
                                            {p.collectionKind === null ? (
                                              p.node.kind === 'primitive' ? (
                                                <>
                                                  <span className={`${typeCls} mr-1`}>{p.typeName}</span>
                                                  <span className="font-mono">{p.name}</span> {renderParamNode(component.id, s.id, st.id, p.id, p.node, [], false)}
                                                </>
                                              ) : (
                                                <div className="space-y-1 inline-block align-top">
                                                  <button
                                                    onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [], (n) => (n.kind === 'struct' ? { ...n, expanded: !n.expanded } : n))}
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
                                                                <span className="font-mono">{f.name}</span> {renderParamNode(component.id, s.id, st.id, p.id, f.node, [f.name], false)}
                                                              </>
                                                            ) : (
                                                              <div className="space-y-1">
                                                                <button
                                                                  onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [f.name], (n) => ((n.kind === 'struct' || n.kind === 'array' || n.kind === 'list') ? { ...n, expanded: !n.expanded } : n))}
                                                                  className={treeToggle}
                                                                >
                                                                  {('expanded' in f.node && f.node.expanded) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                                  <span className={typeCls}>{f.typeName}</span>
                                                                  <span className="font-mono">{f.name}</span>
                                                                </button>
                                                                {'expanded' in f.node && f.node.expanded && (
                                                                  <div className="pl-4">
                                                                    {renderParamNode(component.id, s.id, st.id, p.id, f.node, [f.name], false)}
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
                                                  onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [], (n) => ((n.kind === 'array' || n.kind === 'list' || n.kind === 'struct') ? { ...n, expanded: !n.expanded } : n))}
                                                  className={`${treeToggle} text-xs`}
                                                >
                                                  {(p.node.kind === 'array' || p.node.kind === 'list' || p.node.kind === 'struct') && p.node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                  <span className={typeCls}>{p.collectionKind === 'list' ? `list<${p.typeName}>` : `${p.typeName}[${(p.node.kind === 'array' ? p.node.items.length : 0)}]`}</span>
                                                  <span className="font-mono">{p.name}</span>
                                                </button>
                                                {(p.node.kind === 'array' || p.node.kind === 'list' || p.node.kind === 'struct') && p.node.expanded && (
                                                  <div className="pl-4">
                                                    {renderParamNode(component.id, s.id, st.id, p.id, p.node, [], false)}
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
                                })}
                                <button onClick={() => openAddStep(component.id, s.id)} className={`${dashedAdd} h-8 mt-1 text-xs font-medium`}>
                                  <Plus size={12} /> Test adımı ekle
                                </button>
                              </div>
                            )}
                          </div>
                          )
                        })}
                      </div>
                      <button onClick={() => addScenario(component.id)} className={`${dashedAdd} h-9 flex-shrink-0 text-sm font-medium border-brand/25 text-brand bg-brand/[0.03]`}>
                        <Plus size={14} /> Senaryo ekle
                      </button>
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
            {components.find((c) => c.id === addStepModal.componentId)?.name ?? '-'}
            <span className="text-ink-mute"> · </span>
            {(scenariosByComponent[addStepModal.componentId ?? -1] ?? []).find((s) => s.id === addStepModal.scenarioId)?.name ?? '-'}
          </p>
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
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddStepModal({ open: false, componentId: null, scenarioId: null })} className={btnGhost}>İptal</button>
            <button onClick={addStep} className={btnPrimary}>Ekle</button>
          </div>
        </div>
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
              if (!editScenarioModal.componentId || !editScenarioModal.scenarioId) return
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
              if (!editStepModal.componentId || !editStepModal.scenarioId || !editStepModal.stepId) return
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
