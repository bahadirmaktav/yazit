import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ReactFlow, {
  Background, Controls,
  useEdgesState, useNodesState,
  type Edge, type EdgeMouseHandler, type Node,
} from 'reactflow'
import 'reactflow/dist/style.css'
import { ArrowLeft, Download, GitBranch, Plus } from 'lucide-react'

import { codegenApi, componentsApi, interfacesApi, projectsApi, typesApi } from '../api/client'
import type { Component, CustomType, GeneratedFile, Interface } from '../api/types'
import ComponentNode from '../components/canvas/ComponentNode'
import CustomMiniMap from '../components/canvas/CustomMiniMap'
import InterfaceEdge from '../components/canvas/InterfaceEdge'
import CodePreviewPanel from '../components/panels/CodePreviewPanel'
import RightPanel from '../components/panels/RightPanel'
import TestToolPanel from '../components/panels/TestToolPanel'
import TypesPanel from '../components/panels/TypesPanel'
import Modal from '../components/ui/Modal'

const nodeTypes = { component: ComponentNode }
const edgeTypes = { interface: InterfaceEdge }

function layoutPosition(index: number, total: number) {
  const cols = Math.max(Math.ceil(Math.sqrt(total)), 1)
  const col = index % cols
  const row = Math.floor(index / cols)
  return { x: 80 + col * 220, y: 80 + row * 140 }
}

const MIN_RIGHT_WIDTH  = 260
const MAX_RIGHT_WIDTH  = 800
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
  const [selectedInterface, setSelectedInterface] = useState<Interface | null>(null)

  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])

  // Panel boyutları
  const [rightWidth, setRightWidth]       = useState(500)
  const [bottomHeight, setBottomHeight]   = useState(130)

  // Resize drag state
  const isResizingH = useRef(false)
  const isResizingV = useRef(false)
  const dragStartX  = useRef(0)
  const dragStartY  = useRef(0)
  const dragStartRW = useRef(500)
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
  const loadAll = useCallback(async () => {
    const [compsRes, ifacesRes, typesRes, projectsRes] = await Promise.all([
      componentsApi.list(pid),
      interfacesApi.list(pid),
      typesApi.list(pid),
      projectsApi.list(),
    ])
    setComponents(compsRes.data)
    setInterfaces(ifacesRes.data)
    setCustomTypes(typesRes.data)
    setProjectName(projectsRes.data.find((project) => project.id === pid)?.name ?? `Proje ${pid}`)
  }, [pid])

  useEffect(() => { loadAll() }, [loadAll])

  // ── React Flow graph ───────────────────────────────────────────────────────
  useEffect(() => {
    const newNodes: Node[] = components.map((c, i) => ({
      id: String(c.id),
      type: 'component',
      position: layoutPosition(i, components.length),
      data: { label: c.name },
    }))

    const newEdges: Edge[] = interfaces.map((iface) => ({
      id: String(iface.id),
      source: String(iface.component_a_id),
      target: String(iface.component_b_id),
      type: 'interface',
      selected: selectedInterface?.id === iface.id,
      data: { label: iface.name },
    }))

    setNodes(newNodes)
    setEdges(newEdges)
  }, [components, interfaces, selectedInterface, setNodes, setEdges])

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
        setRightWidth(Math.max(MIN_RIGHT_WIDTH, Math.min(MAX_RIGHT_WIDTH, dragStartRW.current + delta)))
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

  return (
    <div className="flex flex-col h-screen bg-surface overflow-hidden">
      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-surface-border flex-shrink-0">
        <button
          onClick={() => navigate('/projects')}
          className="text-slate-400 hover:text-white transition-colors"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="font-semibold text-white text-sm">{projectName} Proje Editoru</h1>
      </header>

      {/* Main area */}
      <div className="flex flex-1 overflow-hidden">

        {/* ── Sol: Arayüz tanımlama + Tipler ───────────────────────────────── */}
        <div
          className="flex flex-col flex-1 min-w-0 overflow-hidden border-r border-surface-border"
        >
          {selectedInterface ? (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto">
                <RightPanel
                  projectId={pid}
                  iface={selectedInterface}
                  components={components}
                  customTypeNames={customTypeNames}
                  onClose={() => setSelectedInterface(null)}
                />
              </div>
              <TypesPanel
                projectId={pid}
                types={customTypes}
                onChanged={loadAll}
              />
            </div>
          ) : (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 flex items-center justify-center">
                <p className="text-slate-600 text-sm text-center px-6">
                  Bir arayüze tıklayarak detayları görüntüleyin
                </p>
              </div>
              <TypesPanel
                projectId={pid}
                types={customTypes}
                onChanged={loadAll}
              />
            </div>
          )}
        </div>

        {/* Yatay resize handle */}
        <div
          onMouseDown={startHResize}
          className="w-1.5 bg-surface-border hover:bg-primary cursor-col-resize
                     flex-shrink-0 transition-colors"
        />

        {/* ── Sağ: Canvas + Alt panel ───────────────────────────────────────── */}
        <div className="flex flex-col flex-shrink-0 overflow-hidden" style={{ width: rightWidth }}>

          {/* Tab header */}
          <div className="flex flex-shrink-0 border-b border-surface-border bg-surface-raised">
            {(['canvas', 'code', 'test'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setRightTab(tab)}
                className={`px-4 py-2 text-xs font-medium transition-colors
                  ${rightTab === tab
                    ? 'text-white border-b-2 border-primary -mb-px'
                    : 'text-slate-500 hover:text-slate-300'}`}
              >
                {tab === 'canvas' ? 'Canvas' : tab === 'code' ? 'Kod Onizleme' : 'Test Araci'}
              </button>
            ))}
          </div>

          {rightTab === 'code' && previewComponent ? (
            <div className="flex-1 overflow-hidden">
              <CodePreviewPanel
                component={previewComponent}
                files={previewFiles}
                onDownload={() => handleDownload(previewComponent)}
              />
            </div>
          ) : rightTab === 'code' ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-slate-600 text-sm text-center px-6">
                Bileşen listesinden "Üret" butonuna tıklayarak kodu önizleyin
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
          <div className={`flex-1 relative overflow-hidden ${rightTab !== 'canvas' ? 'hidden' : ''}`}>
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
              <Background color="#3a3a5c" gap={20} />
              <Controls />
              <CustomMiniMap />

              {/* Canvas overlay: ekleme butonları */}
              <div className="absolute top-3 left-3 z-10 flex gap-2">
                <button
                  onClick={() => { setAddCompOpen(true); setCompName('') }}
                  className="flex items-center gap-1.5 text-xs bg-surface-raised/90 hover:bg-surface-raised
                             border border-surface-border text-slate-300 px-3 py-1.5 rounded-lg
                             transition-colors backdrop-blur-sm shadow"
                >
                  <Plus size={12} /> Bileşen
                </button>
                <button
                  onClick={() => { setAddIfaceOpen(true); setIfaceForm({ name: '', component_a_id: '', component_b_id: '' }) }}
                  disabled={components.length < 2}
                  className="flex items-center gap-1.5 text-xs bg-surface-raised/90 hover:bg-surface-raised
                             border border-surface-border text-slate-300 px-3 py-1.5 rounded-lg
                             transition-colors backdrop-blur-sm shadow
                             disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Plus size={12} /> Arayüz
                </button>
              </div>
            </ReactFlow>
          </div>

          {/* Dikey resize handle */}
          {rightTab === 'canvas' && (
            <div
              onMouseDown={startVResize}
              className="h-1.5 bg-surface-border hover:bg-primary cursor-row-resize
                         flex-shrink-0 transition-colors"
            />
          )}

          {/* Alt panel: Bileşenler + Arayüzler */}
          {rightTab === 'canvas' && <div
            className="flex-shrink-0 bg-surface-raised overflow-hidden flex"
            style={{ height: bottomHeight }}
          >
            {/* Bileşenler */}
            <div className="flex-1 min-w-0 overflow-y-auto px-4 py-2 border-r border-surface-border">
              <p className="text-xs text-slate-500 uppercase tracking-wide mb-2 text-center">Bileşenler</p>
              {components.length === 0
                ? <p className="text-xs text-slate-600">Henüz bileşen yok.</p>
                : (
                  <div className="flex flex-col gap-1">
                    {components.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center gap-2 bg-surface border border-surface-border rounded-lg px-3 py-1.5"
                      >
                        <span className="text-sm text-white flex-1 truncate">{c.name}</span>
                        <button
                          onClick={() => handlePreview(c)}
                          className="flex items-center gap-1 text-xs text-slate-400 hover:text-primary transition-colors flex-shrink-0"
                          title="Kodu Üret"
                        >
                          <Download size={12} /> Üret
                        </button>
                      </div>
                    ))}
                  </div>
                )
              }
            </div>

            {/* Arayüzler */}
            <div className="flex-1 min-w-0 overflow-y-auto px-4 py-2">
              <p className="text-xs text-slate-500 uppercase tracking-wide mb-2 text-center">Arayüzler</p>
              {interfaces.length === 0
                ? <p className="text-xs text-slate-600">Henüz arayüz yok.</p>
                : (
                  <div className="flex flex-col gap-1">
                    {interfaces.map((iface) => {
                      const compA = components.find((c) => c.id === iface.component_a_id)
                      const compB = components.find((c) => c.id === iface.component_b_id)
                      const isSelected = selectedInterface?.id === iface.id
                      return (
                        <button
                          key={iface.id}
                          onClick={() => setSelectedInterface(iface)}
                          className={`flex items-center gap-2 rounded-lg px-3 py-1.5 border
                                      transition-colors text-sm
                                      ${isSelected
                                        ? 'bg-primary/20 border-primary text-white'
                                        : 'bg-surface border-surface-border text-slate-300 hover:border-slate-500'}`}
                        >
                          <GitBranch size={12} className="flex-shrink-0" />
                          <span>{iface.name}</span>
                          <span className="text-xs text-slate-500">
                            {compA?.name} ↔ {compB?.name}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              }
            </div>
          </div>}
        </div>
      </div>

      {/* Add Component Modal */}
      <Modal open={addCompOpen} onClose={() => setAddCompOpen(false)} title="Bileşen Ekle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Bileşen adı"
            value={compName}
            onChange={(e) => setCompName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddComponent()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddCompOpen(false)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddComponent} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
        </div>
      </Modal>

      {/* Add Interface Modal */}
      <Modal open={addIfaceOpen} onClose={() => setAddIfaceOpen(false)} title="Arayüz Ekle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Arayüz adı"
            value={ifaceForm.name}
            onChange={(e) => setIfaceForm({ ...ifaceForm, name: e.target.value })}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div>
            <p className="text-xs text-slate-400 mb-1">Bileşen A</p>
            <select
              value={ifaceForm.component_a_id}
              onChange={(e) => setIfaceForm({ ...ifaceForm, component_a_id: e.target.value })}
              className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                         text-white focus:outline-none focus:border-primary text-sm"
            >
              <option value="">Seç...</option>
              {components.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1">Bileşen B</p>
            <select
              value={ifaceForm.component_b_id}
              onChange={(e) => setIfaceForm({ ...ifaceForm, component_b_id: e.target.value })}
              className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                         text-white focus:outline-none focus:border-primary text-sm"
            >
              <option value="">Seç...</option>
              {components
                .filter((c) => String(c.id) !== ifaceForm.component_a_id)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </select>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddIfaceOpen(false)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddInterface} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
