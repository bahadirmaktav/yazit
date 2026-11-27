import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ReactFlow, {
  Background, Controls,
  useEdgesState, useNodesState,
  type Edge, type EdgeMouseHandler, type Node,
} from 'reactflow'
import 'reactflow/dist/style.css'
import {
  AlertTriangle, ArrowLeft, ChevronRight, Code2, Cpu, FlaskConical, GitBranch, MousePointerClick, Plus, Tag,
  Users, Workflow,
} from 'lucide-react'

import {
  authApi, codegenApi, componentsApi, interfacesApi, membersApi, projectsApi, releasesApi, typesApi,
} from '../api/client'
import type {
  Component, CustomType, GeneratedFile, Interface, ProjectMember, ProjectRelease, ProjectRole,
} from '../api/types'
import MembersEditor from '../components/projects/MembersEditor'
import { ROLE_LABEL, canEditDesign, isOwner } from '../lib/roles'
import ReleasesModal from '../components/versioning/ReleasesModal'
import { componentReleaseWarnings, interfaceReleaseInfo, versionLabel } from '../lib/versionStatus'
import ComponentNode from '../components/canvas/ComponentNode'
import CustomMiniMap from '../components/canvas/CustomMiniMap'
import InterfaceEdge from '../components/canvas/InterfaceEdge'
import CodePreviewPanel from '../components/panels/CodePreviewPanel'
import RightPanel from '../components/panels/RightPanel'
import TestToolPanel from '../components/panels/TestToolPanel'
import TypesPanel from '../components/panels/TypesPanel'
import type { TypesPanelMode } from '../components/panels/TypesPanel'
import Logo from '../components/ui/Logo'
import Modal from '../components/ui/Modal'
import {
  PANEL_TONE, btnGhost, btnPrimary, inputCls, labelCls, panelLabel, panelTile,
} from '../components/ui/styles'

const nodeTypes = { component: ComponentNode }
const edgeTypes = { interface: InterfaceEdge }

function layoutPosition(index: number, total: number) {
  const cols = Math.max(Math.ceil(Math.sqrt(total)), 1)
  const col = index % cols
  const row = Math.floor(index / cols)
  return { x: 80 + col * 220, y: 80 + row * 140 }
}

const MIN_RIGHT_WIDTH  = 260
/** Varsayılan genişlik; sürükleyerek sayfanın yarısına kadar (ama en az buna kadar) genişletilebilir. */
const DEFAULT_RIGHT_WIDTH = 800
const MIN_BOTTOM_HEIGHT = 80
const MAX_BOTTOM_HEIGHT = 280

export default function ProjectEditor() {
  const { projectId } = useParams<{ projectId: string }>()
  const pid = Number(projectId)
  const navigate = useNavigate()

  const [components, setComponents]       = useState<Component[]>([])
  const [interfaces, setInterfaces]       = useState<Interface[]>([])
  const [customTypes, setCustomTypes]     = useState<CustomType[]>([])
  const [projectName, setProjectName] = useState('Proje')
  const [myRole, setMyRole] = useState<ProjectRole | null>(null)
  const [userId, setUserId] = useState<number | null>(null)
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [membersOpen, setMembersOpen] = useState(false)
  const [selectedInterface, setSelectedInterface] = useState<Interface | null>(null)
  const [typesMode, setTypesMode] = useState<TypesPanelMode>('normal')

  // Proje sürümleri — seçim yalnızca UI state'inde (varsayılan: en son oluşturulan)
  const [releases, setReleases] = useState<ProjectRelease[]>([])
  const [selectedReleaseId, setSelectedReleaseId] = useState<number | null>(null)
  const [releasesOpen, setReleasesOpen] = useState(false)

  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])

  // Panel boyutları
  const [rightWidth, setRightWidth]       = useState(DEFAULT_RIGHT_WIDTH)
  const [bottomHeight, setBottomHeight]   = useState(MAX_BOTTOM_HEIGHT)

  // Resize drag state
  const isResizingH = useRef(false)
  const isResizingV = useRef(false)
  const dragStartX  = useRef(0)
  const dragStartY  = useRef(0)
  const dragStartRW = useRef(500)
  const mainRef     = useRef<HTMLDivElement>(null)
  const dragStartBH = useRef(130)

  // Right panel tabs
  const [rightTab, setRightTab] = useState<'canvas' | 'code' | 'test'>('canvas')
  const [previewComponent, setPreviewComponent] = useState<Component | null>(null)
  const [previewFiles, setPreviewFiles] = useState<GeneratedFile[]>([])

  // Modals
  const [addCompOpen, setAddCompOpen] = useState(false)
  const [compName, setCompName]       = useState('')
  const [addIfaceOpen, setAddIfaceOpen] = useState(false)
  const [ifaceForm, setIfaceForm]     = useState({ name: '', component_a_id: '', component_b_id: '' })

  // ── Veri yükleme ──────────────────────────────────────────────────────────
  const loadReleases = useCallback(async () => {
    const res = await releasesApi.list(pid)
    setReleases(res.data)
    setSelectedReleaseId((cur) =>
      cur !== null && res.data.some((r) => r.id === cur) ? cur : (res.data[0]?.id ?? null))
  }, [pid])

  const loadAll = useCallback(async () => {
    const [compsRes, ifacesRes, typesRes, projectsRes] = await Promise.all([
      componentsApi.list(pid),
      interfacesApi.list(pid),
      typesApi.list(pid),
      projectsApi.list(),
      loadReleases(),
    ])
    setComponents(compsRes.data)
    setInterfaces(ifacesRes.data)
    setCustomTypes(typesRes.data)
    const project = projectsRes.data.find((p) => p.id === pid)
    setProjectName(project?.name ?? `Proje ${pid}`)
    setMyRole(project?.my_role ?? null)
  }, [pid, loadReleases])

  /** Arayüz içeriği değişince versiyon / taslak durumunu yenile. */
  const refreshInterfaces = useCallback(async () => {
    const res = await interfacesApi.list(pid)
    setInterfaces(res.data)
  }, [pid])

  const selectedRelease = releases.find((r) => r.id === selectedReleaseId) ?? null
  // Seçili arayüzün güncel durumu (latest_version / has_draft_changes) listeden gelir
  const currentInterface = selectedInterface
    ? interfaces.find((i) => i.id === selectedInterface.id) ?? selectedInterface
    : null

  useEffect(() => { loadAll() }, [loadAll])
  useEffect(() => { authApi.me().then((r) => setUserId(r.data.id)).catch(() => {}) }, [])

  // Rol yüklenene kadar da salt-okunur: otomatik kayıtlar yetkisiz tetiklenmesin
  const readOnly = !canEditDesign(myRole)

  const openMembers = async () => {
    const res = await membersApi.list(pid)
    setMembers(res.data)
    setMembersOpen(true)
  }

  // ── React Flow graph ───────────────────────────────────────────────────────
  useEffect(() => {
    // Mevcut düğümler (kullanıcının sürüklediği pozisyon + ölçülen boyutlar) korunur;
    // yalnızca yeni bileşenler varsayılan yerleşimle eklenir.
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]))
      return components.map((c, i): Node => {
        const data = { label: c.name, warnings: componentReleaseWarnings(c.id, interfaces, selectedRelease) }
        const existing = byId.get(String(c.id))
        return existing
          ? { ...existing, data }
          : { id: String(c.id), type: 'component', position: layoutPosition(i, components.length), data }
      })
    })

    const newEdges: Edge[] = interfaces.map((iface) => ({
      id: String(iface.id),
      source: String(iface.component_a_id),
      target: String(iface.component_b_id),
      type: 'interface',
      selected: selectedInterface?.id === iface.id,
      data: {
        label: iface.name,
        version: versionLabel(iface),
        draft: iface.has_draft_changes,
        warning: (() => {
          const info = interfaceReleaseInfo(iface, selectedRelease)
          return info.status === 'outdated' || info.status === 'missing' ? info.message : ''
        })(),
      },
    }))

    setEdges(newEdges)
  }, [components, interfaces, selectedInterface, selectedRelease, setNodes, setEdges])

  // ── Edge tıklama ──────────────────────────────────────────────────────────
  const onEdgeClick: EdgeMouseHandler = useCallback((_event, edge) => {
    const iface = interfaces.find((i) => String(i.id) === edge.id)
    if (iface) setSelectedInterface(iface)
  }, [interfaces])

  // ── Resize: mouse event listener'ları ────────────────────────────────────
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (isResizingH.current) {
        const delta = dragStartX.current - e.clientX
        const max = Math.max(DEFAULT_RIGHT_WIDTH, (mainRef.current?.clientWidth ?? window.innerWidth) / 2)
        setRightWidth(Math.max(MIN_RIGHT_WIDTH, Math.min(max, dragStartRW.current + delta)))
      }
      if (isResizingV.current) {
        const delta = dragStartY.current - e.clientY
        setBottomHeight(Math.max(MIN_BOTTOM_HEIGHT, Math.min(MAX_BOTTOM_HEIGHT, dragStartBH.current + delta)))
      }
    }
    const onMouseUp = () => {
      isResizingH.current = false
      isResizingV.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
    return () => {
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  const startHResize = (e: React.MouseEvent) => {
    isResizingH.current = true
    dragStartX.current  = e.clientX
    dragStartRW.current = rightWidth
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    e.preventDefault()
  }

  const startVResize = (e: React.MouseEvent) => {
    isResizingV.current = true
    dragStartY.current  = e.clientY
    dragStartBH.current = bottomHeight
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    e.preventDefault()
  }

  // ── Aksiyonlar ────────────────────────────────────────────────────────────
  const handleAddComponent = async () => {
    if (!compName.trim()) return
    await componentsApi.create(pid, compName.trim())
    setAddCompOpen(false)
    setCompName('')
    loadAll()
  }

  const handleAddInterface = async () => {
    if (!ifaceForm.name || !ifaceForm.component_a_id || !ifaceForm.component_b_id) return
    await interfacesApi.create(pid, {
      name: ifaceForm.name,
      component_a_id: Number(ifaceForm.component_a_id),
      component_b_id: Number(ifaceForm.component_b_id),
    })
    setAddIfaceOpen(false)
    setIfaceForm({ name: '', component_a_id: '', component_b_id: '' })
    loadAll()
  }

  const handlePreview = async (c: Component) => {
    const res = await codegenApi.preview(pid, c.id)
    setPreviewFiles(res.data.files)
    setPreviewComponent(c)
    setRightTab('code')
  }

  const handleDownload = async (c: Component) => {
    await codegenApi.generate(pid, c.id, c.name)
  }

  const customTypeNames = useMemo(() => customTypes.map((t) => t.name), [customTypes])

  const TABS = [
    { key: 'canvas', label: 'Canvas', icon: Workflow },
    { key: 'code', label: 'Kod önizleme', icon: Code2 },
    { key: 'test', label: 'Test aracı', icon: FlaskConical },
  ] as const

  return (
    <div className="flex flex-col h-screen bg-canvas text-ink overflow-hidden">
      {/* Üst bant — giriş ve projeler sayfasıyla aynı gradyan */}
      <header
        className="relative flex items-center gap-4 h-14 px-4 flex-shrink-0 overflow-hidden text-white
                   bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_55%,#22406e_100%)]"
      >
        <div aria-hidden className="pointer-events-none absolute -top-16 right-24 w-72 h-40 rounded-full bg-mint/20 blur-[70px]" />
        <button
          onClick={() => navigate('/projects')}
          title="Projelere dön"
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
          <span className="font-medium truncate">{projectName}</span>
        </nav>

        {myRole && !isOwner(myRole) && (
          <span
            title={readOnly ? 'Tasarımı düzenleyemezsin; Test Tool senaryoları serbest' : undefined}
            className="relative flex-shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium
                       bg-white/10 border border-white/20 text-white/85"
          >
            {readOnly ? 'Salt okunur' : ROLE_LABEL[myRole]}
          </span>
        )}

        {/* Proje sürümü seçici */}
        <div className="relative ml-auto flex items-center gap-1.5">
          <Tag size={14} className="text-white/60" />
          <span className="text-xs text-white/60">Sürüm</span>
          <select
            value={selectedReleaseId ?? ''}
            onChange={(e) => setSelectedReleaseId(e.target.value ? Number(e.target.value) : null)}
            title="Rozetler bu sürüme göre gösterilir"
            className="h-8 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 px-2 text-sm text-white
                       focus:outline-none focus:ring-2 focus:ring-white/30 [&>option]:text-ink"
          >
            <option value="">{releases.length === 0 ? 'Sürüm yok' : 'Seçili değil'}</option>
            {releases.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <button
            onClick={() => setReleasesOpen(true)}
            className="h-8 px-3 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 border border-white/15
                       text-white/90 hover:text-white transition-colors"
          >
            {readOnly ? 'Sürümler' : 'Sürümleri yönet'}
          </button>
          <button
            onClick={openMembers}
            className="h-8 px-3 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 border border-white/15
                       text-white/90 hover:text-white transition-colors flex items-center gap-1.5"
          >
            <Users size={13} /> Üyeler
          </button>
        </div>
      </header>

      {/* Main area */}
      <div ref={mainRef} className="flex flex-1 overflow-hidden">

        {/* ── Sol: Arayüz tanımlama + Tipler ───────────────────────────────── */}
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden bg-white">
          <div className="flex-1 min-h-0 overflow-hidden">
            {currentInterface ? (
              <RightPanel
                projectId={pid}
                iface={currentInterface}
                components={components}
                customTypeNames={customTypeNames}
                onClose={() => setSelectedInterface(null)}
                onChanged={refreshInterfaces}
                onDiscarded={loadAll}
                readOnly={readOnly}
              />
            ) : (
              <div className="h-full flex flex-col">
              <div className={`flex items-center gap-2.5 px-5 h-12 flex-shrink-0 ${PANEL_TONE.brand.head}`}>
                <span className={`${panelTile} ${PANEL_TONE.brand.tile}`}><GitBranch size={13} /></span>
                <span className={`${panelLabel} ${PANEL_TONE.brand.label}`}>Arayüz</span>
              </div>
              <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                <span className="w-12 h-12 rounded-2xl bg-brand/[0.07] text-brand flex items-center justify-center">
                  <MousePointerClick size={20} />
                </span>
                <p className="mt-4 text-sm font-semibold text-ink">Bir arayüz seç</p>
                <p className="mt-1 text-sm text-ink-soft max-w-xs">
                  Servisleri, mesajları ve parametreleri düzenlemek için canvas'taki bir bağlantıya
                  ya da alttaki listeden bir arayüze tıkla.
                </p>
              </div>
              </div>
            )}
          </div>
          <TypesPanel
            projectId={pid}
            types={customTypes}
            onChanged={loadAll}
            mode={typesMode}
            onModeChange={setTypesMode}
            readOnly={readOnly}
          />
        </div>

        {/* Yatay resize handle */}
        <div className="relative w-px bg-edge flex-shrink-0 group">
          <div
            onMouseDown={startHResize}
            className="absolute inset-y-0 -left-1 -right-1 z-20 cursor-col-resize
                       group-hover:bg-brand-focus/30 transition-colors"
          />
        </div>

        {/* ── Sağ: Canvas + Alt panel ───────────────────────────────────────── */}
        <div className="flex flex-col flex-shrink-0 overflow-hidden" style={{ width: rightWidth }}>

          {/* Sekmeler */}
          <div className={`flex items-center h-12 px-3 flex-shrink-0 bg-white ${PANEL_TONE.sky.head}`}>
            <div className="flex gap-1 p-1 rounded-lg bg-sky-600/[0.07] border border-sky-500/15">
              {TABS.map((tab) => {
                const active = rightTab === tab.key
                const Icon = tab.icon
                return (
                  <button
                    key={tab.key}
                    onClick={() => setRightTab(tab.key)}
                    className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium transition-colors
                      ${active
                        ? 'bg-white text-sky-800 shadow-sm border border-sky-500/20'
                        : 'text-ink-soft hover:text-ink border border-transparent'}`}
                  >
                    <Icon size={13} className={active ? 'text-sky-600' : 'text-ink-mute'} />
                    {tab.label}
                  </button>
                )
              })}
            </div>
          </div>

          {rightTab === 'code' && previewComponent ? (
            <div className="flex-1 overflow-hidden">
              <CodePreviewPanel
                key={previewComponent.id}
                component={previewComponent}
                files={previewFiles}
                onDownload={() => handleDownload(previewComponent)}
              />
            </div>
          ) : rightTab === 'code' ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8 bg-white">
              <span className="w-12 h-12 rounded-2xl bg-brand/[0.07] text-brand flex items-center justify-center">
                <Code2 size={20} />
              </span>
              <p className="mt-4 text-sm font-semibold text-ink">Henüz önizleme yok</p>
              <p className="mt-1 text-sm text-ink-soft max-w-xs">
                Canvas sekmesindeki bileşen listesinden <span className="font-medium text-ink">Kodu üret</span>'e tıkla.
              </p>
            </div>
          ) : null}

          {rightTab === 'test' && (
            <div className="flex-1 overflow-hidden">
              <TestToolPanel
                projectId={pid}
                components={components}
                interfaces={interfaces}
              />
            </div>
          )}

          {/* Canvas (only rendered when canvas tab active) */}
          <div className={`flex-1 relative overflow-hidden bg-canvas ${rightTab !== 'canvas' ? 'hidden' : ''}`}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onEdgeClick={onEdgeClick}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesConnectable={false}
              fitView
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#c9cdd6" gap={20} size={1.2} />
              <Controls showInteractive={false} />
              <CustomMiniMap />

              {/* Canvas overlay: ekleme butonları */}
              {!readOnly && <div className="absolute top-3 left-3 z-10 flex gap-2">
                <button
                  onClick={() => { setAddCompOpen(true); setCompName('') }}
                  className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium
                             bg-white border border-edge text-ink hover:border-[#c9cdd6]
                             shadow-[0_6px_16px_-12px_rgba(15,17,21,0.4)] transition"
                >
                  <Plus size={13} className="text-brand" /> Bileşen
                </button>
                <button
                  onClick={() => { setAddIfaceOpen(true); setIfaceForm({ name: '', component_a_id: '', component_b_id: '' }) }}
                  disabled={components.length < 2}
                  title={components.length < 2 ? 'Arayüz için en az iki bileşen gerekir' : undefined}
                  className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium
                             bg-white border border-edge text-ink hover:border-[#c9cdd6]
                             shadow-[0_6px_16px_-12px_rgba(15,17,21,0.4)] transition
                             disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus size={13} className="text-brand" /> Arayüz
                </button>
              </div>}
            </ReactFlow>
          </div>

          {/* Dikey resize handle */}
          {rightTab === 'canvas' && (
            <div className="relative h-px bg-edge flex-shrink-0 group">
              <div
                onMouseDown={startVResize}
                className="absolute inset-x-0 -top-1 -bottom-1 z-20 cursor-row-resize
                           group-hover:bg-brand-focus/30 transition-colors"
              />
            </div>
          )}

          {/* Alt panel: Bileşenler + Arayüzler */}
          {rightTab === 'canvas' && <div
            className="flex-shrink-0 bg-white overflow-hidden flex"
            style={{ height: bottomHeight }}
          >
            {/* Bileşenler */}
            <div className="flex-1 min-w-0 flex flex-col border-r border-edge">
              <div className={`flex items-center gap-2.5 px-4 h-12 flex-shrink-0 ${PANEL_TONE.teal.head}`}>
                <span className={`${panelTile} ${PANEL_TONE.teal.tile}`}><Cpu size={13} /></span>
                <span className={`${panelLabel} ${PANEL_TONE.teal.label}`}>
                  Bileşenler <span className="font-medium opacity-70">· {components.length}</span>
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
              {components.length === 0
                ? <p className="text-xs text-ink-mute px-1">Henüz bileşen yok.</p>
                : (
                  <div className="flex flex-col gap-0.5">
                    {components.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-canvas transition-colors"
                      >
                        <Cpu size={13} className="text-ink-mute flex-shrink-0" />
                        <span className="text-sm text-ink flex-1 truncate">{c.name}</span>
                        <ComponentWarning warnings={componentReleaseWarnings(c.id, interfaces, selectedRelease)} />
                        <button
                          onClick={() => handlePreview(c)}
                          className="flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium
                                     text-brand bg-brand/[0.06] hover:bg-brand/[0.12] transition-colors flex-shrink-0"
                          title="Kodu üret ve önizle"
                        >
                          <Code2 size={11} /> Kodu üret
                        </button>
                      </div>
                    ))}
                  </div>
                )
              }
              </div>
            </div>

            {/* Arayüzler */}
            <div className="flex-1 min-w-0 flex flex-col">
              <div className={`flex items-center gap-2.5 px-4 h-12 flex-shrink-0 ${PANEL_TONE.teal.head}`}>
                <span className={`${panelTile} ${PANEL_TONE.teal.tile}`}><GitBranch size={13} /></span>
                <span className={`${panelLabel} ${PANEL_TONE.teal.label}`}>
                  Arayüzler <span className="font-medium opacity-70">· {interfaces.length}</span>
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
              {interfaces.length === 0
                ? <p className="text-xs text-ink-mute px-1">Henüz arayüz yok.</p>
                : (
                  <div className="flex flex-col gap-0.5">
                    {interfaces.map((iface) => {
                      const compA = components.find((c) => c.id === iface.component_a_id)
                      const compB = components.find((c) => c.id === iface.component_b_id)
                      const isSelected = selectedInterface?.id === iface.id
                      const info = interfaceReleaseInfo(iface, selectedRelease)
                      const warn = info.status === 'outdated' || info.status === 'missing'
                      return (
                        <button
                          key={iface.id}
                          onClick={() => setSelectedInterface(iface)}
                          className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm
                                      border transition-colors
                                      ${isSelected
                                        ? 'bg-brand/[0.06] border-brand-focus/40 text-ink'
                                        : 'border-transparent text-ink hover:bg-canvas'}`}
                        >
                          <GitBranch size={13} className={`flex-shrink-0 ${isSelected ? 'text-brand-focus' : 'text-ink-mute'}`} />
                          <span className="font-medium truncate">{iface.name}</span>
                          <span
                            title={iface.latest_version === null
                              ? 'Henüz kaydedilmiş versiyon yok'
                              : iface.has_draft_changes
                              ? `v${iface.latest_version} sonrasında kaydedilmemiş değişiklik var`
                              : `Güncel hal v${iface.latest_version} ile aynı`}
                            className={`flex-shrink-0 px-1.5 rounded text-[10px] font-semibold font-mono border
                              ${iface.has_draft_changes
                                ? 'bg-amber-50 text-amber-700 border-amber-200/70'
                                : 'bg-brand/[0.05] text-brand border-brand/15'}`}
                          >
                            {versionLabel(iface)}
                          </span>
                          {warn && (
                            <span title={info.message} className="flex-shrink-0 text-amber-500">
                              <AlertTriangle size={13} />
                            </span>
                          )}
                          <span className="ml-auto pl-2 min-w-0 text-xs text-ink-mute truncate text-right">
                            {compA?.name} ↔ {compB?.name}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              }
              </div>
            </div>
          </div>}
        </div>
      </div>

      <ReleasesModal
        open={releasesOpen}
        projectId={pid}
        interfaces={interfaces}
        components={components}
        releases={releases}
        selectedId={selectedReleaseId}
        onSelect={setSelectedReleaseId}
        onChanged={loadReleases}
        onClose={() => setReleasesOpen(false)}
        readOnly={readOnly}
      />

      <Modal tone="light" size="lg" open={membersOpen} onClose={() => setMembersOpen(false)} title="Proje üyeleri">
        <MembersEditor
          members={members}
          currentUserId={userId}
          readOnly={!isOwner(myRole)}
          onAdd={async (u, role) => {
            const r = await membersApi.add(pid, u.id, role)
            setMembers((ms) => [...ms, r.data].sort((a, b) => a.username.localeCompare(b.username)))
          }}
          onRoleChange={async (id, role) => {
            const r = await membersApi.update(pid, id, role)
            setMembers((ms) => ms.map((m) => (m.user_id === id ? r.data : m)))
            if (id === userId) loadAll()  // kendi rolü değişti → yetkiler de değişir
          }}
          onRemove={async (id) => {
            await membersApi.remove(pid, id)
            setMembers((ms) => ms.filter((m) => m.user_id !== id))
          }}
        />
        {!isOwner(myRole) && (
          <p className="mt-3 text-xs text-ink-mute">Üyeleri yalnızca proje sahipleri değiştirebilir.</p>
        )}
      </Modal>

      {/* Add Component Modal */}
      <Modal tone="light" open={addCompOpen} onClose={() => setAddCompOpen(false)} title="Bileşen ekle">
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Bileşen adı</label>
            <input
              autoFocus
              placeholder="Örn. Controller"
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddComponent()}
              className={inputCls}
            />
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddCompOpen(false)} className={btnGhost}>İptal</button>
            <button onClick={handleAddComponent} disabled={!compName.trim()} className={btnPrimary}>Ekle</button>
          </div>
        </div>
      </Modal>

      {/* Add Interface Modal */}
      <Modal tone="light" open={addIfaceOpen} onClose={() => setAddIfaceOpen(false)} title="Arayüz ekle">
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Arayüz adı</label>
            <input
              autoFocus
              placeholder="Örn. Motion"
              value={ifaceForm.name}
              onChange={(e) => setIfaceForm({ ...ifaceForm, name: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Bileşen A</label>
              <select
                value={ifaceForm.component_a_id}
                onChange={(e) => setIfaceForm({ ...ifaceForm, component_a_id: e.target.value })}
                className={inputCls}
              >
                <option value="">Seç…</option>
                {components.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Bileşen B</label>
              <select
                value={ifaceForm.component_b_id}
                onChange={(e) => setIfaceForm({ ...ifaceForm, component_b_id: e.target.value })}
                className={inputCls}
              >
                <option value="">Seç…</option>
                {components
                  .filter((c) => String(c.id) !== ifaceForm.component_a_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
            </div>
          </div>
          <div className="flex gap-2 justify-end pt-1">
            <button onClick={() => setAddIfaceOpen(false)} className={btnGhost}>İptal</button>
            <button
              onClick={handleAddInterface}
              disabled={!ifaceForm.name || !ifaceForm.component_a_id || !ifaceForm.component_b_id}
              className={btnPrimary}
            >
              Ekle
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

/** Bileşenin, seçili sürümle uyuşmayan arayüzleri varsa gösterilen işaret. */
function ComponentWarning({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null
  return (
    <span title={warnings.join('\n')} className="flex-shrink-0 text-amber-500">
      <AlertTriangle size={13} />
    </span>
  )
}
