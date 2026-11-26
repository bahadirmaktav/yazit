import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, Download, Eye, EyeOff, Lock, Pencil, Play, Plus, RotateCcw, Square, Trash2, Upload } from 'lucide-react'
import { componentsApi, interfacesApi, messagesApi, parametersApi, projectsApi, servicesApi, typesApi } from '../api/client'
import type { Component, CustomType, Interface, Parameter } from '../api/types'
import { TestAgentClient, type AgentEvent } from '../api/testAgentClient'
import Modal from '../components/ui/Modal'

type RuntimeRole = 'SERVER' | 'CLIENT'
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
        host: cfg.host || '127.0.0.1',
        port: Number(cfg.port),
        role: cfg.role,
      })
      if (!result.connected) {
        setLinkConnections((prev) => ({ ...prev, [key]: 'disconnected' }))
        pushAgentLog('ui.link.check.failed', {
          primaryId,
          peerId,
          host: cfg.host || '127.0.0.1',
          port: cfg.port,
          role: cfg.role,
          reason: result.reason ?? 'Baglanti dogrulanamadi',
        })
        return
      }
      setLinkConnections((prev) => ({ ...prev, [key]: 'connected' }))
      pushAgentLog('ui.link.check.ok', { primaryId, peerId, host: cfg.host || '127.0.0.1', port: cfg.port, role: cfg.role })
    } catch (err) {
      setLinkConnections((prev) => ({ ...prev, [key]: 'disconnected' }))
      pushAgentLog('ui.link.check.failed', {
        primaryId,
        peerId,
        host: cfg.host || '127.0.0.1',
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
              role: preferred.cfg.role === 'SERVER' ? 'CLIENT' : 'SERVER',
              host: preferred.cfg.host || '127.0.0.1',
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
        window.alert('Gecersiz senaryo dosyasi formati.')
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
      window.alert('Dosya okunamadi veya JSON gecersiz.')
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
          <span className="text-slate-500">=</span>
          {enums.length > 0 ? (
            <select
              value={node.value}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className="bg-surface border border-surface-border rounded px-2 py-0.5 text-[11px] text-white"
            >
              {enums.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          ) : (
            <input
              value={node.value}
              onChange={(e) => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, value: e.target.value }))}
              className="bg-surface border border-surface-border rounded px-2 py-0.5 text-[11px] text-white w-36"
            />
          )}
        </span>
      )
    }
    if (node.kind === 'struct') {
      return (
        <div className="space-y-1">
          {withHeader && <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, expanded: !node.expanded }))} className="flex items-center gap-1 text-[11px] text-slate-300">
            {node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {node.typeName}
          </button>}
          {node.expanded && (
            <div className="pl-4 space-y-1">
              {node.fields.map((f) => (
                <div key={f.name} className="text-[11px] text-slate-300">
                  {f.node.kind === 'primitive' ? (
                    <>
                      <span className="text-primary mr-1">{f.typeName}</span>
                      {f.name} {renderParamNode(componentId, scenarioId, stepId, paramId, f.node, [...path, f.name], false)}
                    </>
                  ) : (
                    <div className="space-y-1">
                      <button
                        onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, [...path, f.name], (n) => ((n.kind === 'struct' || n.kind === 'array' || n.kind === 'list') ? { ...n, expanded: !n.expanded } : n))}
                        className="flex items-center gap-1 text-[11px] text-slate-300"
                      >
                        {('expanded' in f.node && f.node.expanded) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span className="text-primary">{f.typeName}</span>
                        <span>{f.name}</span>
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
        {withHeader && <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, expanded: !node.expanded }))} className="flex items-center gap-1 text-[11px] text-slate-300">
          {node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>}
        {node.expanded && (
          <div className="pl-4 space-y-1">
            {node.items.map((item, idx) => (
              <div key={idx} className="text-[11px] text-slate-300">[{idx}] {renderParamNode(componentId, scenarioId, stepId, paramId, item, [...path, String(idx)], true)}</div>
            ))}
            {node.kind === 'list' && (
              <button onClick={() => mutateParamNode(componentId, scenarioId, stepId, paramId, path, () => ({ ...node, items: [...node.items, baseNode(node.typeName, customTypes)] }))} className="flex items-center gap-1 text-xs text-slate-500 hover:text-primary">
                <Plus size={10} /> Eleman Ekle
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  if (loading) {
    return <div className="h-screen bg-surface text-slate-300 flex items-center justify-center">Yukleniyor...</div>
  }

  return (
    <div className="min-h-screen bg-surface text-white">
      <header className="flex items-center justify-between px-4 py-3 border-b border-surface-border">
        <div className="flex items-center gap-3">
          <h1 className="font-semibold text-sm">{projectName} Test Araci</h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              onClick={() => setActiveComponentsPanelOpen((prev) => !prev)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded border border-surface-border text-xs tracking-wide text-slate-200 hover:text-white hover:border-primary"
            >
              <span className="font-medium">AKTIF BILESENLER</span>
              <span className="text-[11px] text-slate-400">{activeComponentIds.length}/{components.length}</span>
            </button>
            {activeComponentsPanelOpen && (
              <div className="absolute right-0 top-9 z-20 w-72 rounded-lg border border-surface-border bg-surface-raised p-3 shadow-xl space-y-2">
                <p className="text-[11px] text-slate-400">Sayfada aktif calisacak bilesenleri secin.</p>
                <div className="rounded border border-surface-border bg-surface max-h-64 overflow-y-auto px-2.5 py-2 space-y-1.5">
                  {components.length === 0 && <p className="text-[11px] text-slate-500">Projede bilesen yok.</p>}
                  {components.map((component) => {
                    const active = activeComponentIds.includes(component.id)
                    return (
                      <label key={component.id} className="flex items-center justify-between gap-2 text-xs text-slate-300 py-1">
                        <span>{component.name}</span>
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleActiveComponent(component.id)}
                          className="accent-primary"
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="relative">
          <button
            onClick={() => setAgentPanelOpen((prev) => !prev)}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded border border-surface-border text-xs tracking-wide text-slate-200 hover:text-white hover:border-primary"
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${agentState === 'connecting' ? 'bg-amber-400' : agentState === 'connected' ? 'bg-emerald-400' : 'bg-red-400'}`}
              title={agentState === 'connected' ? 'Bagli' : agentState === 'connecting' ? 'Baglaniyor' : 'Bagli Degil'}
            />
            <span className="font-medium">LOCAL TEST ARACI</span>
          </button>
          {agentPanelOpen && (
            <div className="absolute right-0 top-8 z-20 w-[30rem] rounded-lg border border-surface-border bg-surface-raised p-3 shadow-xl space-y-2">
              <div className="flex items-center gap-2">
                <input
                  value={agentUrl}
                  onChange={(e) => setAgentUrl(e.target.value)}
                  className="flex-1 bg-surface border border-surface-border rounded px-2 py-1.5 text-xs text-white"
                  placeholder="ws://127.0.0.1:8787"
                />
                {agentState === 'connected' ? (
                  <button onClick={disconnectAgent} className="px-2.5 py-1.5 rounded bg-slate-600 hover:bg-slate-500 text-white text-xs">Baglantiyi Kes</button>
                ) : (
                  <button onClick={() => void connectAgent()} className="px-2.5 py-1.5 rounded bg-primary hover:bg-primary-hover text-white text-xs">Baglan</button>
                )}
              </div>
              <div className="rounded border border-surface-border bg-surface h-44 overflow-y-auto px-2.5 py-2 space-y-1.5">
                {agentEvents.length === 0 ? (
                  <p className="text-[11px] text-slate-500">Henuz log yok.</p>
                ) : (
                  agentEvents.map((evt, idx) => (
                    <div key={`${evt.ts}-${evt.event}-${idx}`} className="text-[11px] text-slate-300">
                      <span className="text-slate-500 mr-1.5">{new Date(evt.ts).toLocaleTimeString()}</span>
                      <span className="text-slate-200">{evt.event}</span>
                      {evt.payload && Object.keys(evt.payload).length > 0 && (
                        <pre className="mt-0.5 text-[10px] text-slate-500 whitespace-pre-wrap break-words">{JSON.stringify(evt.payload)}</pre>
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

      <div className="p-4">
        <div className="mb-3 flex items-start justify-end gap-3">
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {components.map((component) => {
              const active = activeComponentIds.includes(component.id)
              const shown = visibleComponentIds.includes(component.id)
              return (
                <button
                  key={component.id}
                  onClick={() => toggleComponentVisibility(component.id)}
                  disabled={!active}
                  className={`h-7 px-2 rounded border text-[11px] transition-colors inline-flex items-center gap-1 ${!active
                    ? 'border-surface-border text-slate-600 cursor-not-allowed'
                    : shown
                      ? 'border-primary text-white bg-primary/20 hover:bg-primary/30'
                      : 'border-surface-border text-slate-300 hover:border-primary hover:text-white'}`}
                >
                  {shown ? <Eye size={12} /> : <EyeOff size={12} />}
                  <span>{component.name}</span>
                </button>
              )
            })}
          </div>
        </div>

        {activeComponentIds.length === 0 ? (
          <div className="rounded-lg border border-surface-border bg-surface-raised p-4">
            <p className="text-sm text-slate-300">Henuz aktif bilesen secilmedi.</p>
            <p className="text-xs text-slate-500 mt-1">Header uzerindeki "AKTIF BILESENLER" panelinden secim yapin.</p>
          </div>
        ) : shownComponents.length === 0 ? (
          <div className="rounded-lg border border-surface-border bg-surface-raised p-4">
            <p className="text-sm text-slate-300">Aktif bilesenler gizli durumda.</p>
            <p className="text-xs text-slate-500 mt-1">Sag ustteki bilesen butonlarindan gorunur hale getirin.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shownComponents.map((component) => {
              const peers = peersByComponent[component.id] ?? []
              return (
                <section key={component.id} className="rounded-lg border border-surface-border bg-surface-raised p-3 h-[78vh] min-h-[620px] max-h-[880px] flex flex-col gap-3">
                  <div>
                    <p className="text-sm font-semibold">{component.name}</p>
                  </div>

                  <p className="text-xs uppercase tracking-wide text-slate-500">Baglanti Bilesenleri Ayarlari</p>

                  {peers.length === 0 ? (
                    <p className="text-xs text-slate-500">Arayuzu olan baska bilesen yok.</p>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {peers.map((peer) => {
                        const key = keyFor(component.id, peer.id)
                        const cfg = configs[key] ?? { role: 'SERVER' as RuntimeRole, host: '127.0.0.1', port: '' }
                        const disabled = activeComponentIds.includes(peer.id)
                        const expanded = isPeerPanelExpanded(component.id, peer.id, disabled)
                         const connectionState = linkConnections[key] ?? 'disconnected'
                         const connected = connectionState === 'connected'
                         const statusClass = disabled
                           ? 'bg-slate-500'
                           : connectionState === 'checking'
                             ? 'bg-amber-400'
                             : connected
                             ? 'bg-emerald-400'
                             : 'bg-red-400'
                        return (
                          <div key={peer.id} className="rounded border border-surface-border bg-surface p-2.5 space-y-2 h-fit">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                onClick={() => togglePeerPanel(component.id, peer.id, disabled)}
                                disabled={disabled}
                                className="flex items-center gap-1.5 text-left disabled:cursor-not-allowed"
                              >
                                {expanded ? <ChevronDown size={12} className="text-slate-400" /> : <ChevronRight size={12} className="text-slate-400" />}
                                <span className={`h-2.5 w-2.5 rounded-full ${statusClass}`} />
                                <span className="text-xs text-slate-200">{peer.name}</span>
                                {disabled && <Lock size={11} className="text-slate-500" />}
                              </button>
                              <button
                                 onClick={() => void togglePeerConnection(component.id, peer.id, disabled)}
                                 disabled={disabled}
                                 className="px-2.5 py-1.5 rounded bg-primary hover:bg-primary-hover text-white text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                               >
                                 {connectionState === 'checking' ? 'Kontrol Ediliyor' : connected ? 'Baglantiyi Kes' : 'Baglan'}
                               </button>
                            </div>

                            {expanded && (
                              <>
                                <div className="grid grid-cols-3 gap-2">
                                  <label className="text-[11px] text-slate-400 space-y-1 block">
                                    Rol
                                    <select
                                      value={cfg.role}
                                      disabled={disabled}
                                      onChange={(e) => updateConfig(component.id, peer.id, { role: e.target.value as RuntimeRole })}
                                      className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1.5 text-xs text-white disabled:opacity-50"
                                    >
                                      <option value="SERVER">SERVER</option>
                                      <option value="CLIENT">CLIENT</option>
                                    </select>
                                  </label>

                                  <label className="text-[11px] text-slate-400 space-y-1 block col-span-2">
                                    Host
                                    <input
                                      value={cfg.host}
                                      disabled={disabled}
                                      onChange={(e) => updateConfig(component.id, peer.id, { host: e.target.value })}
                                      className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1.5 text-xs text-white disabled:opacity-50"
                                      placeholder="127.0.0.1"
                                    />
                                  </label>
                                </div>

                                <label className="text-[11px] text-slate-400 space-y-1 block">
                                  Port
                                  <input
                                    value={cfg.port}
                                    disabled={disabled}
                                    onChange={(e) => updateConfig(component.id, peer.id, { port: e.target.value.replace(/[^0-9]/g, '') })}
                                    className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1.5 text-xs text-white disabled:opacity-50"
                                    placeholder="9100"
                                  />
                                </label>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  <div className="space-y-2 flex-1 min-h-0 flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs uppercase tracking-wide text-slate-500">Test Senaryolari</p>
                      <div className="flex items-center gap-1.5">
                        {importedFileByComponent[component.id] && <span className="text-[10px] text-slate-600">{importedFileByComponent[component.id]}</span>}
                        <button
                          onClick={() => document.getElementById(`scenario-import-${component.id}`)?.click()}
                          className="h-6 w-6 rounded border border-surface-border text-slate-400 hover:text-primary hover:border-primary flex items-center justify-center"
                          title="Import Scenarios"
                        >
                          <Upload size={12} />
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
                          disabled={(scenariosByComponent[component.id] ?? []).length === 0}
                          className="h-6 w-6 rounded border border-surface-border text-slate-400 hover:text-primary hover:border-primary flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                          title="Export Scenarios"
                        >
                          <Download size={12} />
                        </button>
                        {importedFileByComponent[component.id] && (
                          <button
                            onClick={() => exportScenarios(component, importedFileByComponent[component.id])}
                            className="px-2 h-6 rounded border border-surface-border text-[10px] text-slate-400 hover:text-primary hover:border-primary"
                            title="Kaydet"
                          >
                            Kaydet
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2">
                      {(scenariosByComponent[component.id] ?? []).map((s) => (
                      <div key={s.id} className="rounded-lg border border-surface-border bg-surface">
                        <div className="px-3 py-2 border-b border-surface-border flex items-center justify-between">
                          <button onClick={() => toggleScenario(component.id, s.id)} className="flex items-center gap-1.5">
                            {s.collapsed ? <ChevronRight size={12} className="text-slate-400" /> : <ChevronDown size={12} className="text-slate-400" />}
                            <span className="text-sm text-white">{s.name}</span>
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => void toggleScenarioRun(component.id, s.id)}
                              className={`h-6 w-6 rounded-full flex items-center justify-center ${runningScenarioKey === `${component.id}:${s.id}` ? 'bg-red-500 hover:bg-red-400' : 'bg-emerald-500 hover:bg-emerald-400'}`}
                            >
                              {runningScenarioKey === `${component.id}:${s.id}` ? <Square size={11} className="text-white" /> : <Play size={11} className="text-white" />}
                            </button>
                            <button
                              onClick={() => resetScenarioStatus(component.id, s.id)}
                              className="h-6 w-6 rounded-full bg-slate-600 hover:bg-slate-500 flex items-center justify-center"
                              title="Durumlari Sifirla"
                            >
                              <RotateCcw size={11} className="text-white" />
                            </button>
                            <span className="h-4 w-px bg-surface-border" />
                            <button onClick={() => setEditScenarioModal({ open: true, componentId: component.id, scenarioId: s.id, name: s.name })} className="text-slate-500 hover:text-primary"><Pencil size={12} /></button>
                            <button onClick={() => removeScenario(component.id, s.id)} className="text-slate-600 hover:text-red-400"><Trash2 size={13} /></button>
                          </div>
                        </div>
                        {!s.collapsed && (
                          <div className="px-2 pt-2 pb-1 space-y-1">
                            {s.steps.map((st) => (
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
                                <div className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-surface-border text-left">
                                  {st.direction === 'OUT' && (
                                    <span
                                      className={`h-4 w-0.5 rounded-full ${st.status === 'passed' ? 'bg-emerald-400' : st.status === 'failed' ? 'bg-red-400' : 'bg-slate-600'}`}
                                      title={st.status === 'passed' ? 'Dogrulandi' : st.status === 'failed' ? 'Hatali' : 'Bekleniyor'}
                                    />
                                  )}
                                  <button
                                    onClick={() => setScenariosByComponent((prev) => ({ ...prev, [component.id]: (prev[component.id] ?? []).map((x) => x.id === s.id ? { ...x, steps: x.steps.map((y) => y.id === st.id ? { ...y, expanded: !y.expanded } : y) } : x) }))}
                                    className="flex items-center gap-1.5 flex-1"
                                  >
                                    {st.expanded ? <ChevronDown size={12} className="text-slate-400" /> : <ChevronRight size={12} className="text-slate-400" />}
                                    <span className={`text-xs ${st.direction === 'OUT' ? 'text-emerald-400' : 'text-sky-400'}`}>{st.direction === 'OUT' ? '->' : '<-'}</span>
                                    <span className="text-sm text-slate-200 flex-1 text-left">{st.title}</span>
                                  </button>
                                  <button
                                    onClick={() => setEditStepModal({ open: true, componentId: component.id, scenarioId: s.id, stepId: st.id, title: st.title })}
                                    className="text-slate-500 hover:text-primary"
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    onClick={() => removeStep(component.id, s.id, st.id)}
                                    className="text-slate-600 hover:text-red-400"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                                {st.expanded && (
                                  <div className="ml-5 mb-1 space-y-1">
                                    {st.params.map((p) => (
                                      <div key={p.id} className="text-xs text-slate-300">
                                        {st.direction === 'OUT' && (
                                          <span
                                            className={`inline-block mr-2 h-3 w-0.5 rounded-full align-middle ${st.paramStatus?.[p.id] === 'passed' ? 'bg-emerald-400' : st.paramStatus?.[p.id] === 'failed' ? 'bg-red-400' : 'bg-slate-600'}`}
                                          />
                                        )}
                                        {p.collectionKind === null ? (
                                          p.node.kind === 'primitive' ? (
                                            <>
                                              <span className="text-primary mr-1">{p.typeName}</span>
                                              {p.name} {renderParamNode(component.id, s.id, st.id, p.id, p.node, [], false)}
                                            </>
                                          ) : (
                                            <div className="space-y-1">
                                              <button
                                                onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [], (n) => (n.kind === 'struct' ? { ...n, expanded: !n.expanded } : n))}
                                                className="flex items-center gap-1 text-xs text-slate-300"
                                              >
                                                {p.node.kind === 'struct' && p.node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                <span className="text-primary">{p.typeName}</span>
                                                <span>{p.name}</span>
                                              </button>
                                              {p.node.kind === 'struct' && p.node.expanded && (
                                                <div className="pl-4">
                                                  <div className="space-y-1">
                                                    {p.node.fields.map((f) => (
                                                      <div key={f.name} className="text-[11px] text-slate-300">
                                                        {f.node.kind === 'primitive' ? (
                                                          <>
                                                            <span className="text-primary mr-1">{f.typeName}</span>
                                                            {f.name} {renderParamNode(component.id, s.id, st.id, p.id, f.node, [f.name], false)}
                                                          </>
                                                        ) : (
                                                          <div className="space-y-1">
                                                            <button
                                                              onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [f.name], (n) => ((n.kind === 'struct' || n.kind === 'array' || n.kind === 'list') ? { ...n, expanded: !n.expanded } : n))}
                                                              className="flex items-center gap-1 text-[11px] text-slate-300"
                                                            >
                                                              {('expanded' in f.node && f.node.expanded) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                              <span className="text-primary">{f.typeName}</span>
                                                              <span>{f.name}</span>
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
                                          <div className="space-y-1">
                                            <button
                                              onClick={() => mutateParamNode(component.id, s.id, st.id, p.id, [], (n) => ((n.kind === 'array' || n.kind === 'list' || n.kind === 'struct') ? { ...n, expanded: !n.expanded } : n))}
                                              className="flex items-center gap-1 text-xs text-slate-300"
                                            >
                                              {(p.node.kind === 'array' || p.node.kind === 'list' || p.node.kind === 'struct') && p.node.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                              <span className="text-primary">{p.collectionKind === 'list' ? `list<${p.typeName}>` : `${p.typeName}[${(p.node.kind === 'array' ? p.node.items.length : 0)}]`}</span>
                                              <span>{p.name}</span>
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
                            ))}
                            <button onClick={() => openAddStep(component.id, s.id)} className="w-full flex items-center justify-center gap-1 mt-1 py-1 rounded-md border border-dashed border-surface-border text-slate-600 hover:text-primary hover:border-primary text-xs">
                              <Plus size={11} /> Test Adimi Ekle
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    </div>
                    <button onClick={() => addScenario(component.id)} className="w-full flex items-center justify-center gap-1 py-1 rounded-md border border-dashed border-surface-border text-slate-600 hover:text-primary hover:border-primary text-xs">
                      <Plus size={11} /> Test Senaryosu Ekle
                    </button>
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>

      <Modal
        open={addStepModal.open}
        onClose={() => setAddStepModal({ open: false, componentId: null, scenarioId: null })}
        title={`${components.find((c) => c.id === addStepModal.componentId)?.name ?? '-'} - ${(scenariosByComponent[addStepModal.componentId ?? -1] ?? []).find((s) => s.id === addStepModal.scenarioId)?.name ?? '-'}`}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-center gap-2">
            <button onClick={() => { setStepDirection('OUT'); const x = (messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === 'OUT'); setStepMessageId(x[0] ? String(x[0].id) : '') }} className={`px-3 py-1 text-xs rounded ${stepDirection === 'OUT' ? 'bg-primary text-white' : 'bg-surface text-slate-300'}`}>Giden</button>
            <button onClick={() => { setStepDirection('IN'); const x = (messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === 'IN'); setStepMessageId(x[0] ? String(x[0].id) : '') }} className={`px-3 py-1 text-xs rounded ${stepDirection === 'IN' ? 'bg-primary text-white' : 'bg-surface text-slate-300'}`}>Gelen</button>
          </div>
          <select value={stepMessageId} onChange={(e) => setStepMessageId(e.target.value)} className="w-full bg-surface border border-surface-border rounded px-3 py-2 text-sm text-white">
            {(messagesByComponent[addStepModal.componentId ?? -1] ?? []).filter((m) => m.direction === stepDirection).map((m) => <option key={m.id} value={String(m.id)}>{m.label}</option>)}
          </select>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddStepModal({ open: false, componentId: null, scenarioId: null })} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">Iptal</button>
            <button onClick={addStep} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover rounded text-white">Ekle</button>
          </div>
        </div>
      </Modal>

      <Modal
        open={editScenarioModal.open}
        onClose={() => setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })}
        title="Test Senaryosu Duzenle"
      >
        <div className="space-y-3">
          <input value={editScenarioModal.name} onChange={(e) => setEditScenarioModal((p) => ({ ...p, name: e.target.value }))} className="w-full bg-surface border border-surface-border rounded px-3 py-2 text-white text-sm" />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">Iptal</button>
            <button onClick={() => {
              if (!editScenarioModal.componentId || !editScenarioModal.scenarioId) return
              setScenariosByComponent((prev) => ({
                ...prev,
                [editScenarioModal.componentId!]: (prev[editScenarioModal.componentId!] ?? []).map((s) => s.id === editScenarioModal.scenarioId ? { ...s, name: editScenarioModal.name || 'Senaryo' } : s),
              }))
              setEditScenarioModal({ open: false, componentId: null, scenarioId: null, name: '' })
            }} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover rounded text-white">Kaydet</button>
          </div>
        </div>
      </Modal>

      <Modal
        open={editStepModal.open}
        onClose={() => setEditStepModal({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })}
        title="Test Adimi Duzenle"
      >
        <div className="space-y-3">
          <input value={editStepModal.title} onChange={(e) => setEditStepModal((p) => ({ ...p, title: e.target.value }))} className="w-full bg-surface border border-surface-border rounded px-3 py-2 text-white text-sm" />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditStepModal({ open: false, componentId: null, scenarioId: null, stepId: null, title: '' })} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">Iptal</button>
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
            }} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover rounded text-white">Kaydet</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
