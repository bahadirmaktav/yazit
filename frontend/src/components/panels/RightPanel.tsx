import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  ArrowLeftRight, Braces, ChevronDown, ChevronRight, GitBranch, GitCommitHorizontal, GripVertical, Layers,
  MousePointerClick, Pencil, Plus, Trash2, Undo2, X,
} from 'lucide-react'
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent, Modifier } from '@dnd-kit/core'
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import DiscardChangesModal from '../versioning/DiscardChangesModal'
import SaveVersionModal from '../versioning/SaveVersionModal'
import VersionHistoryModal from '../versioning/VersionHistoryModal'
import { formatVersionDate, versionLabel } from '../../lib/versionStatus'
import { messagesApi, parametersApi, servicesApi } from '../../api/client'
import type { Component, Interface, Message, MessageDirection, Parameter, Service } from '../../api/types'
import {
  PANEL_TONE, btnGhost, btnPrimary, dashedAdd, iconBtn, iconBtnDanger, inputCls, labelCls, panelLabel, panelTile,
  sectionLabel, segment, segmentGroup,
} from '../ui/styles'

const PRIMITIVES = [
  'uint8','uint16','uint32','uint64',
  'int8','int16','int32','int64',
  'float','double','bool','string',
]

const DIRECTIONS: MessageDirection[] = ['A_TO_B', 'B_TO_A']

/** Yön renkleri: A→B yeşil, B→A gök mavisi. */
const DIR_TONE: Record<MessageDirection, { chip: string; tile: string; add: string }> = {
  A_TO_B: {
    chip: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
    tile: 'bg-emerald-50 text-emerald-600',
    add:  'border-emerald-300/70 text-emerald-700 hover:bg-emerald-50 hover:border-emerald-400',
  },
  B_TO_A: {
    chip: 'bg-sky-50 text-sky-700 border-sky-200/70',
    tile: 'bg-sky-50 text-sky-600',
    add:  'border-sky-300/70 text-sky-700 hover:bg-sky-50 hover:border-sky-400',
  },
}

/** Sürüklemeyi dikey eksenle sınırla. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

type Collection = 'list' | 'array' | null

type Editor =
  | { kind: 'service'; mode: 'add' }
  | { kind: 'service'; mode: 'edit'; service: Service }
  | { kind: 'message'; mode: 'add'; serviceId: number }
  | { kind: 'message'; mode: 'edit'; serviceId: number; msg: Message }
  | { kind: 'param'; mode: 'add'; serviceId: number; messageId: number }
  | { kind: 'param'; mode: 'edit'; serviceId: number; messageId: number; param: Parameter }

interface Form {
  name: string
  direction: MessageDirection
  type_name: string
  collection_kind: Collection
  array_size: string
}

const emptyForm: Form = { name: '', direction: 'A_TO_B', type_name: 'uint8', collection_kind: null, array_size: '' }

function typeLabel(p: { type_name: string; collection_kind: Collection; array_size: number | null }) {
  if (p.collection_kind === 'list') return `list<${p.type_name}>`
  if (p.collection_kind === 'array') return `${p.type_name}[${p.array_size}]`
  return p.type_name
}

interface Props {
  projectId: number
  iface: Interface
  components: Component[]
  customTypeNames: string[]
  onClose: () => void
  /** Arayüz içeriği ya da versiyonu değişti (versiyon/taslak durumunu yenilemek için). */
  onChanged: () => void
  /** Taslak geri alındı: tipler ve bileşen adları da değişmiş olabilir, her şeyi yenile. */
  onDiscarded: () => void
  /** Okuyucu: ağaç ve ayrıntılar görünür, ekleme/düzenleme/sıralama/versiyon kaydı kapalı. */
  readOnly?: boolean
}

export default function RightPanel({
  projectId, iface, components, customTypeNames, onClose, onChanged, onDiscarded, readOnly = false,
}: Props) {
  const [services, setServices] = useState<Service[]>([])
  const [messages, setMessages] = useState<Record<number, Message[]>>({})
  const [parameters, setParameters] = useState<Record<number, Parameter[]>>({})
  const [expandedMessages, setExpandedMessages] = useState<Set<number>>(new Set())
  const [collapsedServices, setCollapsedServices] = useState<Set<number>>(new Set())

  const [editor, setEditor] = useState<Editor | null>(null)
  const [form, setForm] = useState<Form>(emptyForm)
  const [flash, setFlash] = useState('')
  const [editorKey, setEditorKey] = useState(0)
  const [saveOpen, setSaveOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)

  const compA = components.find((c) => c.id === iface.component_a_id)
  const compB = components.find((c) => c.id === iface.component_b_id)

  const dirLabel = (dir: MessageDirection) =>
    dir === 'A_TO_B'
      ? `${compA?.name ?? 'A'} → ${compB?.name ?? 'B'}`
      : `${compB?.name ?? 'B'} → ${compA?.name ?? 'A'}`

  // --- Loading ---------------------------------------------------------------
  const loadParameters = useCallback(async (serviceId: number, messageId: number) => {
    const res = await parametersApi.list(projectId, iface.id, serviceId, messageId)
    setParameters((prev) => ({ ...prev, [messageId]: res.data }))
  }, [projectId, iface.id])

  const loadMessages = useCallback(async (serviceId: number) => {
    const res = await messagesApi.list(projectId, iface.id, serviceId)
    setMessages((prev) => ({ ...prev, [serviceId]: res.data }))
    for (const m of res.data) loadParameters(serviceId, m.id)
  }, [projectId, iface.id, loadParameters])

  const loadServices = useCallback(async () => {
    const res = await servicesApi.list(projectId, iface.id)
    setServices(res.data)
    for (const svc of res.data) loadMessages(svc.id)
  }, [projectId, iface.id, loadMessages])

  useEffect(() => {
    setEditor(null)
    loadServices()
  }, [loadServices])

  // --- Tree toggles ------------------------------------------------------------
  const toggleService = (svcId: number) => {
    setCollapsedServices((prev) => {
      const next = new Set(prev)
      next.has(svcId) ? next.delete(svcId) : next.add(svcId)
      return next
    })
  }

  const toggleMessage = (msgId: number) => {
    setExpandedMessages((prev) => {
      const next = new Set(prev)
      next.has(msgId) ? next.delete(msgId) : next.add(msgId)
      return next
    })
  }

  const expandMessage = (msgId: number) =>
    setExpandedMessages((prev) => (prev.has(msgId) ? prev : new Set(prev).add(msgId)))

  // --- Editor ------------------------------------------------------------------
  const openEditor = (e: Editor) => {
    setEditor(e)
    setFlash('')
    setEditorKey((k) => k + 1)
    if (e.kind === 'service') {
      setForm({ ...emptyForm, name: e.mode === 'edit' ? e.service.name : '' })
    } else if (e.kind === 'message') {
      setForm(e.mode === 'edit'
        ? { ...emptyForm, name: e.msg.name, direction: e.msg.direction }
        : { ...emptyForm, direction: form.direction })
    } else {
      if (e.mode === 'edit') {
        setForm({
          ...emptyForm,
          name: e.param.name,
          type_name: e.param.type_name,
          collection_kind: e.param.collection_kind,
          array_size: e.param.array_size == null ? '' : String(e.param.array_size),
        })
      } else {
        setForm(emptyForm)
        expandMessage(e.messageId)
      }
    }
  }

  const closeEditor = () => { setEditor(null); setFlash('') }

  const openAddMessage = (serviceId: number, direction: MessageDirection) => {
    openEditor({ kind: 'message', mode: 'add', serviceId })
    setForm({ ...emptyForm, direction })
  }

  const formValid =
    form.name.trim().length > 0 &&
    !(editor?.kind === 'param' && form.collection_kind === 'array' &&
      (!form.array_size || parseInt(form.array_size) < 1))

  /** Ekleme sonrası formu açık tut, adı temizle — art arda giriş için. */
  const continueAdding = (label: string) => {
    setFlash(`"${label}" eklendi`)
    setForm((f) => ({ ...f, name: '' }))
    setEditorKey((k) => k + 1)
  }

  const handleSubmit = async () => {
    if (readOnly || !editor || !formValid) return
    const name = form.name.trim()

    if (editor.kind === 'service') {
      if (editor.mode === 'add') {
        await servicesApi.create(projectId, iface.id, { name })
        closeEditor()
      } else {
        await servicesApi.update(projectId, iface.id, editor.service.id, { name })
        closeEditor()
      }
      loadServices()
      onChanged()
      return
    }

    if (editor.kind === 'message') {
      if (editor.mode === 'add') {
        await messagesApi.create(projectId, iface.id, editor.serviceId, { name, direction: form.direction })
        continueAdding(name)
      } else {
        await messagesApi.update(projectId, iface.id, editor.serviceId, editor.msg.id, { name, direction: form.direction })
        closeEditor()
      }
      loadMessages(editor.serviceId)
      onChanged()
      return
    }

    const payload = {
      name,
      type_name: form.type_name,
      collection_kind: form.collection_kind,
      array_size: form.collection_kind === 'array' ? parseInt(form.array_size) : null,
    }
    if (editor.mode === 'add') {
      const existing = parameters[editor.messageId] ?? []
      await parametersApi.create(projectId, iface.id, editor.serviceId, editor.messageId, { ...payload, order: existing.length })
      continueAdding(name)
    } else {
      await parametersApi.update(projectId, iface.id, editor.serviceId, editor.messageId, editor.param.id, payload)
      closeEditor()
    }
    loadParameters(editor.serviceId, editor.messageId)
    onChanged()
  }

  const handleDelete = async () => {
    if (readOnly || !editor || editor.mode !== 'edit') return
    if (editor.kind === 'service') {
      if (!confirm(`"${editor.service.name}" servisini ve tüm mesajlarını silmek istiyor musunuz?`)) return
      await servicesApi.delete(projectId, iface.id, editor.service.id)
      closeEditor()
      loadServices()
    } else if (editor.kind === 'message') {
      if (!confirm(`"${editor.msg.name}" mesajını silmek istiyor musunuz?`)) return
      await messagesApi.delete(projectId, iface.id, editor.serviceId, editor.msg.id)
      closeEditor()
      loadMessages(editor.serviceId)
    } else {
      await parametersApi.delete(projectId, iface.id, editor.serviceId, editor.messageId, editor.param.id)
      closeEditor()
      loadParameters(editor.serviceId, editor.messageId)
    }
    onChanged()
  }

  // --- Drag & drop -------------------------------------------------------------
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = async (serviceId: number, dir: MessageDirection, event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const all = messages[serviceId] ?? []
    const group = all.filter((m) => m.direction === dir)
    const from = group.findIndex((m) => m.id === active.id)
    const to = group.findIndex((m) => m.id === over.id)
    if (from < 0 || to < 0) return
    const moved = arrayMove(group, from, to)
    const other = all.filter((m) => m.direction !== dir)
    const next = dir === 'A_TO_B' ? [...moved, ...other] : [...other, ...moved]
    setMessages((prev) => ({ ...prev, [serviceId]: next.map((m, i) => ({ ...m, order: i })) }))
    try {
      await messagesApi.reorder(projectId, iface.id, serviceId, next.map((m) => m.id))
      onChanged()
    } catch {
      loadMessages(serviceId)
    }
  }

  // --- Derived -----------------------------------------------------------------
  const allMessages = Object.values(messages).flat()
  const stats = {
    services: services.length,
    aToB: allMessages.filter((m) => m.direction === 'A_TO_B').length,
    bToA: allMessages.filter((m) => m.direction === 'B_TO_A').length,
    params: allMessages.reduce((n, m) => n + (parameters[m.id]?.length ?? 0), 0),
  }

  const isEditing = {
    service: (id: number) => editor?.kind === 'service' && editor.mode === 'edit' && editor.service.id === id,
    message: (id: number) =>
      (editor?.kind === 'message' && editor.mode === 'edit' && editor.msg.id === id) ||
      (editor?.kind === 'param' && editor.messageId === id),
    param: (id: number) => editor?.kind === 'param' && editor.mode === 'edit' && editor.param.id === id,
  }

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Header */}
      <div className={`flex items-center justify-between gap-3 px-5 h-12 flex-shrink-0 ${PANEL_TONE.brand.head}`}>
        <div className="min-w-0 flex items-center gap-2.5">
          <span className={`${panelTile} ${PANEL_TONE.brand.tile}`}><GitBranch size={13} /></span>
          <span className={`${panelLabel} ${PANEL_TONE.brand.label} flex-shrink-0`}>Arayüz</span>
          <span className="h-4 w-px bg-brand/20 flex-shrink-0" />
          <h2 className="text-sm font-semibold text-ink truncate">{iface.name}</h2>
          <div className="flex items-center gap-1.5 text-xs min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-white border border-brand/15 font-medium text-ink truncate">{compA?.name}</span>
            <ArrowLeftRight size={12} className="text-brand/60 flex-shrink-0" />
            <span className="px-2 py-0.5 rounded-md bg-white border border-brand/15 font-medium text-ink truncate">{compB?.name}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={() => setHistoryOpen(true)}
            title={(iface.latest_version === null
              ? 'Henüz kaydedilmiş versiyon yok'
              : `${iface.has_draft_changes
                ? `v${iface.latest_version} sonrasında kaydedilmemiş değişiklikler var`
                : `Güncel hal v${iface.latest_version} ile aynı`} · v${iface.latest_version} kaydı: ${formatVersionDate(iface.latest_version_date)}`)
              + '\nVersiyon geçmişi ve farklar için tıkla'}
            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold font-mono transition-colors
              ${iface.has_draft_changes
                ? 'bg-amber-50 text-amber-700 border-amber-200/70 hover:bg-amber-100'
                : 'bg-white text-brand border-brand/15 hover:bg-brand/[0.05]'}`}
          >
            {versionLabel(iface)}
          </button>
          {!readOnly && iface.has_draft_changes && iface.latest_version !== null && (
            <button
              onClick={() => setDiscardOpen(true)}
              title={`Kaydedilmemiş değişiklikleri at, v${iface.latest_version} haline dön`}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border border-edge
                         bg-white text-ink-soft hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition"
            >
              <Undo2 size={13} /> Geri al
            </button>
          )}
          {!readOnly && <button
            onClick={() => setSaveOpen(true)}
            disabled={!iface.has_draft_changes}
            title={iface.has_draft_changes ? 'Güncel hali yeni bir versiyon olarak dondur' : 'Kaydedilecek değişiklik yok'}
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium
                       bg-brand text-white hover:bg-brand-hover transition
                       disabled:bg-white disabled:text-ink-mute disabled:border disabled:border-edge disabled:cursor-not-allowed"
          >
            <GitCommitHorizontal size={13} /> Versiyonu kaydet
          </button>}
          <button onClick={onClose} title="Kapat" className={iconBtn}>
            <X size={16} />
          </button>
        </div>
      </div>
      <SaveVersionModal
        open={saveOpen}
        projectId={projectId}
        iface={iface}
        onClose={() => setSaveOpen(false)}
        onSaved={onChanged}
      />
      <DiscardChangesModal
        open={discardOpen}
        projectId={projectId}
        iface={iface}
        onClose={() => setDiscardOpen(false)}
        onDiscarded={() => {
          setEditor(null)
          loadServices()
          onDiscarded()
        }}
      />
      <VersionHistoryModal
        open={historyOpen}
        projectId={projectId}
        iface={iface}
        onClose={() => setHistoryOpen(false)}
      />

      <div className="flex flex-1 min-h-0">
        {/* ── Tree ─────────────────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0 overflow-y-auto">
          <div className="p-4 space-y-4">
            {services.length === 0 && (
              <p className="text-sm text-ink-soft px-1">
                Bu arayüzde henüz servis yok.{!readOnly && ' Mesajları gruplamak için bir servis ekle.'}
              </p>
            )}

            {services.map((svc) => {
              const collapsed = collapsedServices.has(svc.id)
              const svcMsgs = messages[svc.id] ?? []
              const editingSvc = isEditing.service(svc.id)
              return (
                <section
                  key={svc.id}
                  className={`rounded-xl border bg-white overflow-hidden shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-colors
                    ${editingSvc ? 'border-brand-focus/50 ring-2 ring-brand-focus/15' : 'border-edge'}`}
                >
                  {/* Service header */}
                  <div className={`group flex items-center gap-2.5 pl-2 pr-2.5 py-2.5 bg-brand/[0.035] ${collapsed ? '' : 'border-b border-edge'}`}>
                    <button
                      onClick={() => toggleService(svc.id)}
                      className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                    >
                      {collapsed
                        ? <ChevronRight size={14} className="text-ink-mute flex-shrink-0" />
                        : <ChevronDown size={14} className="text-ink-mute flex-shrink-0" />}
                      <span className="w-7 h-7 rounded-lg bg-brand text-white flex items-center justify-center flex-shrink-0">
                        <Layers size={14} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-brand/60 leading-none">Servis</span>
                        <span className="block mt-1 text-sm font-semibold text-ink truncate leading-none">{svc.name}</span>
                      </span>
                      <span className="ml-1 px-1.5 py-0.5 rounded-md bg-white border border-edge text-[11px] text-ink-mute flex-shrink-0">
                        {svcMsgs.length} mesaj
                      </span>
                    </button>
                    <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={() => openEditor({ kind: 'service', mode: 'edit', service: svc })}
                        title={readOnly ? 'Servis ayrıntıları' : 'Servisi düzenle'}
                        className={iconBtn}
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Direction groups */}
                  {!collapsed && DIRECTIONS.map((dir, di) => {
                    const dirMsgs = svcMsgs.filter((m) => m.direction === dir)
                    const tone = DIR_TONE[dir]
                    return (
                      <div key={dir} className={`px-3 pt-3 pb-3 ${di === 1 ? 'border-t border-edge/70' : ''}`}>
                        <div className="flex items-center gap-2 mb-2 px-1">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${tone.chip}`}>
                            {dirLabel(dir)}
                          </span>
                        </div>

                        <DndContext
                          sensors={sensors}
                          collisionDetection={closestCenter}
                          modifiers={[verticalOnly]}
                          onDragEnd={(e) => handleDragEnd(svc.id, dir, e)}
                        >
                          <SortableContext items={dirMsgs.map((m) => m.id)} strategy={verticalListSortingStrategy}>
                            <div className="space-y-1">
                              {dirMsgs.map((msg) => (
                                <SortableMessage
                                  key={msg.id}
                                  msg={msg}
                                  draggable={!readOnly && dirMsgs.length > 1}
                                  readOnly={readOnly}
                                  open={expandedMessages.has(msg.id)}
                                  editing={isEditing.message(msg.id)}
                                  params={parameters[msg.id]}
                                  isParamEditing={isEditing.param}
                                  addingParam={editor?.kind === 'param' && editor.mode === 'add' && editor.messageId === msg.id}
                                  onToggle={() => toggleMessage(msg.id)}
                                  onEdit={() => openEditor({ kind: 'message', mode: 'edit', serviceId: svc.id, msg })}
                                  onEditParam={(param) => openEditor({ kind: 'param', mode: 'edit', serviceId: svc.id, messageId: msg.id, param })}
                                  onAddParam={() => openEditor({ kind: 'param', mode: 'add', serviceId: svc.id, messageId: msg.id })}
                                />
                              ))}
                            </div>
                          </SortableContext>
                        </DndContext>

                        {!readOnly && <button
                          onClick={() => openAddMessage(svc.id, dir)}
                          className={`mt-2 w-full h-8 flex items-center justify-center gap-1.5 rounded-lg border border-dashed
                                      text-xs font-medium transition-colors ${tone.add}`}
                        >
                          <Plus size={12} /> Mesaj ekle
                        </button>}
                        {readOnly && dirMsgs.length === 0 && (
                          <p className="px-1 text-xs text-ink-mute">Mesaj yok.</p>
                        )}
                      </div>
                    )
                  })}
                </section>
              )
            })}

            {!readOnly && <button
              onClick={() => openEditor({ kind: 'service', mode: 'add' })}
              className={`w-full h-10 flex items-center justify-center gap-1.5 rounded-xl border border-dashed text-sm font-medium transition-colors
                ${editor?.kind === 'service' && editor.mode === 'add'
                  ? 'border-brand bg-brand/[0.07] text-brand'
                  : 'border-brand/30 text-brand bg-brand/[0.025] hover:bg-brand/[0.07] hover:border-brand/50'}`}
            >
              <Plus size={14} /> Servis ekle
            </button>}
          </div>
        </div>

        {/* ── Inspector ────────────────────────────────────────────────────── */}
        <aside className="w-[320px] flex-shrink-0 border-l border-edge bg-canvas/50 overflow-y-auto">
          {editor ? (
            <Inspector
              key={editorKey}
              editor={editor}
              form={form}
              setForm={setForm}
              valid={formValid}
              flash={flash}
              services={services}
              messages={messages}
              dirLabel={dirLabel}
              customTypeNames={customTypeNames}
              onSubmit={handleSubmit}
              onDelete={handleDelete}
              onClose={closeEditor}
              readOnly={readOnly}
            />
          ) : (
            <InspectorEmpty stats={stats} readOnly={readOnly} />
          )}
        </aside>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sortable message row
// ---------------------------------------------------------------------------

interface SortableMessageProps {
  msg: Message
  draggable: boolean
  open: boolean
  editing: boolean
  params: Parameter[] | undefined
  isParamEditing: (id: number) => boolean
  addingParam: boolean
  onToggle: () => void
  onEdit: () => void
  onEditParam: (p: Parameter) => void
  onAddParam: () => void
  readOnly: boolean
}

function SortableMessage({
  msg, draggable, open, editing, params, isParamEditing, addingParam,
  onToggle, onEdit, onEditParam, onAddParam, readOnly,
}: SortableMessageProps) {
  const {
    attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging,
  } = useSortable({ id: msg.id, disabled: !draggable })

  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
    position: 'relative',
  }
  const paramCount = params?.length

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`rounded-lg border transition-[box-shadow,background-color,border-color] duration-150
        ${isDragging
          ? 'bg-white border-brand-focus/40 shadow-[0_12px_28px_-10px_rgba(30,27,75,0.35)] ring-2 ring-brand-focus/20'
          : editing
          ? 'bg-brand-focus/[0.04] border-brand-focus/40'
          : open
          ? 'bg-white border-edge shadow-[0_1px_2px_rgba(16,24,40,0.05)]'
          : 'bg-white border-transparent hover:border-edge'}`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => e.key === 'Enter' && onToggle()}
        className="group flex items-center gap-1.5 pl-0.5 pr-1.5 py-1.5 cursor-pointer text-left select-none"
      >
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          title={draggable ? 'Sürükleyerek sırala' : undefined}
          className={`p-0.5 rounded text-ink-mute/70 transition
            ${draggable
              ? `cursor-grab active:cursor-grabbing hover:text-ink hover:bg-canvas ${isDragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`
              : 'opacity-0 pointer-events-none'}`}
        >
          <GripVertical size={14} />
        </button>
        {open
          ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" />
          : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />}
        <span className="text-sm font-medium text-ink flex-1 truncate">{msg.name}</span>
        {paramCount !== undefined && (
          <span className="text-[11px] text-ink-mute flex-shrink-0">
            {paramCount === 0 ? 'parametresiz' : `${paramCount} parametre`}
          </span>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); onEdit() }}
          title={readOnly ? 'Mesaj ayrıntıları' : 'Mesajı düzenle'}
          className={`${iconBtn} opacity-0 group-hover:opacity-100 ${editing ? 'opacity-100 text-brand-focus' : ''}`}
        >
          <Pencil size={12} />
        </button>
      </div>

      {open && (
        <div className="ml-[34px] mr-2 mb-2 pl-3 border-l border-edge space-y-0.5">
          {(params ?? []).map((p) => {
            const editingP = isParamEditing(p.id)
            return (
              <div
                key={p.id}
                className={`group flex items-center justify-between gap-2 px-2 py-1 rounded-md transition-colors
                  ${editingP ? 'bg-brand-focus/[0.06] ring-1 ring-brand-focus/40' : 'hover:bg-canvas'}`}
              >
                <div className="flex items-baseline gap-2 min-w-0 font-mono text-xs">
                  <span className="text-brand-focus flex-shrink-0">{typeLabel(p)}</span>
                  <span className="text-ink truncate">{p.name}</span>
                </div>
                <button
                  onClick={() => onEditParam(p)}
                  title={readOnly ? 'Parametre ayrıntıları' : 'Parametreyi düzenle'}
                  className={`${iconBtn} opacity-0 group-hover:opacity-100 ${editingP ? 'opacity-100 text-brand-focus' : ''}`}
                >
                  <Pencil size={11} />
                </button>
              </div>
            )
          })}
          {params && params.length === 0 && (
            <p className="px-2 py-1 text-xs text-ink-mute">Parametre yok.</p>
          )}
          {!readOnly && <button
            onClick={onAddParam}
            className={`${dashedAdd} mt-1 h-7 text-xs font-medium ${addingParam ? '!border-brand-focus !text-brand-focus bg-brand-focus/[0.04]' : ''}`}
          >
            <Plus size={11} /> Parametre ekle
          </button>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Inspector
// ---------------------------------------------------------------------------

interface InspectorProps {
  editor: Editor
  form: Form
  setForm: (updater: (f: Form) => Form) => void
  valid: boolean
  flash: string
  services: Service[]
  messages: Record<number, Message[]>
  dirLabel: (d: MessageDirection) => string
  customTypeNames: string[]
  onSubmit: () => void
  onDelete: () => void
  onClose: () => void
  readOnly: boolean
}

function Inspector({
  editor, form, setForm, valid, flash, services, messages, dirLabel, customTypeNames,
  onSubmit, onDelete, onClose, readOnly,
}: InspectorProps) {
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!readOnly) nameRef.current?.focus() }, [readOnly])

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }))

  const svcName = editor.kind === 'service'
    ? undefined
    : services.find((s) => s.id === editor.serviceId)?.name
  const msgName = editor.kind === 'param'
    ? (messages[editor.serviceId] ?? []).find((m) => m.id === editor.messageId)?.name
    : undefined

  const noun = editor.kind === 'service' ? 'Servis' : editor.kind === 'message' ? 'Mesaj' : 'Parametre'
  const accusative = editor.kind === 'service' ? 'Servisi' : editor.kind === 'message' ? 'Mesajı' : 'Parametreyi'
  const title = readOnly ? `${noun} ayrıntıları` : editor.mode === 'add' ? `${noun} ekle` : `${accusative} düzenle`
  const Icon = editor.kind === 'service' ? Layers : editor.kind === 'message' ? ArrowLeftRight : Braces
  const iconTone = editor.kind === 'service'
    ? 'bg-brand text-white'
    : editor.kind === 'message'
    ? DIR_TONE[form.direction].tile
    : 'bg-violet-50 text-violet-600'

  const placeholder = editor.kind === 'service' ? 'Örn. MotionService' : editor.kind === 'message' ? 'Örn. setVelocity' : 'Örn. linear'

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') onClose()
  }

  let crumbs: ReactNode = null
  if (svcName) {
    crumbs = (
      <p className="mt-1 text-xs text-ink-mute truncate">
        {svcName}{msgName && <> <span className="text-ink-mute/60">›</span> {msgName}</>}
      </p>
    )
  }

  return (
    <div className="p-4" onKeyDown={onKeyDown}>
      <div className="flex items-start gap-3">
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${iconTone}`}>
          <Icon size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {crumbs}
        </div>
        <button onClick={onClose} title="Kapat (Esc)" className={iconBtn}>
          <X size={15} />
        </button>
      </div>

      <form
        className="mt-5"
        onSubmit={(e) => { e.preventDefault(); onSubmit() }}
      >
        <fieldset disabled={readOnly} className="space-y-4 disabled:opacity-90">
        <div>
          <label className={labelCls}>{noun} adı</label>
          <input
            ref={nameRef}
            placeholder={placeholder}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            className={`${inputCls} bg-white`}
          />
        </div>

        {editor.kind === 'message' && (
          <div>
            <label className={labelCls}>Yön</label>
            <div className={`${segmentGroup} bg-white`}>
              {DIRECTIONS.map((d) => (
                <button key={d} type="button" onClick={() => set({ direction: d })} className={`${segment(form.direction === d)} truncate px-2`}>
                  {dirLabel(d)}
                </button>
              ))}
            </div>
          </div>
        )}

        {editor.kind === 'param' && (
          <>
            <div>
              <label className={labelCls}>Tip</label>
              <select value={form.type_name} onChange={(e) => set({ type_name: e.target.value })} className={`${inputCls} bg-white`}>
                <optgroup label="Primitifler">
                  {PRIMITIVES.map((t) => <option key={t} value={t}>{t}</option>)}
                </optgroup>
                {customTypeNames.length > 0 && (
                  <optgroup label="Kullanıcı tanımlı">
                    {customTypeNames.map((t) => <option key={t} value={t}>{t}</option>)}
                  </optgroup>
                )}
              </select>
            </div>
            <div>
              <label className={labelCls}>Koleksiyon</label>
              <div className={`${segmentGroup} bg-white`}>
                {(['scalar', 'list', 'array'] as const).map((kind) => {
                  const v = kind === 'scalar' ? null : kind
                  return (
                    <button key={kind} type="button" onClick={() => set({ collection_kind: v, array_size: '' })} className={segment(form.collection_kind === v)}>
                      {kind === 'scalar' ? 'Tekil' : kind === 'list' ? 'Liste' : 'Dizi'}
                    </button>
                  )
                })}
              </div>
            </div>
            {form.collection_kind === 'array' && (
              <div>
                <label className={labelCls}>Boyut</label>
                <input
                  type="number"
                  min="1"
                  placeholder="Örn. 8"
                  value={form.array_size}
                  onChange={(e) => set({ array_size: e.target.value })}
                  className={`${inputCls} bg-white`}
                />
              </div>
            )}
            <p className="text-xs text-ink-mute">
              Önizleme: <span className="font-mono text-ink-soft">{typeLabel({ ...form, array_size: form.array_size ? parseInt(form.array_size) : null })} {form.name || '…'}</span>
            </p>
          </>
        )}

        {flash && (
          <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/70 rounded-md px-2.5 py-1.5">
            {flash} — bir sonrakini yazabilirsin.
          </p>
        )}

        </fieldset>

        <div className="flex items-center gap-2 pt-5">
          {!readOnly && (
            <button type="submit" disabled={!valid} className={btnPrimary}>
              {editor.mode === 'add' ? 'Ekle' : 'Kaydet'}
            </button>
          )}
          <button type="button" onClick={onClose} className={btnGhost}>
            {readOnly ? 'Kapat' : editor.mode === 'add' && flash ? 'Bitti' : 'İptal'}
          </button>
        </div>
      </form>

      {!readOnly && editor.mode === 'edit' && (
        <div className="mt-6 pt-4 border-t border-edge">
          <button
            onClick={onDelete}
            className={`${iconBtnDanger} inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium`}
          >
            <Trash2 size={13} /> {accusative} sil
          </button>
          {editor.kind === 'service' && (
            <p className="mt-1 px-2 text-[11px] text-ink-mute">Servisin tüm mesajları da silinir.</p>
          )}
        </div>
      )}
    </div>
  )
}

function InspectorEmpty({ stats, readOnly }: {
  stats: { services: number; aToB: number; bToA: number; params: number }
  readOnly: boolean
}) {
  const cells = [
    { label: 'Servis', value: stats.services },
    { label: 'Mesaj', value: stats.aToB + stats.bToA },
    { label: 'Parametre', value: stats.params },
  ]
  return (
    <div className="p-4">
      <p className={sectionLabel}>Özet</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {cells.map((c) => (
          <div key={c.label} className="rounded-lg bg-white border border-edge px-2.5 py-2">
            <p className="text-[11px] text-ink-mute">{c.label}</p>
            <p className="text-lg font-semibold text-ink leading-tight">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-col items-center text-center px-2">
        <span className="w-10 h-10 rounded-xl bg-white border border-edge text-brand flex items-center justify-center">
          <MousePointerClick size={17} />
        </span>
        <p className="mt-3 text-sm font-medium text-ink">
          {readOnly ? 'Ayrıntılar için bir öğe seç' : 'Düzenlemek için bir öğe seç'}
        </p>
        <p className="mt-1 text-xs leading-5 text-ink-soft">
          Kalem ikonuna tıkla; ayrıntılar burada açılır.
          {readOnly
            ? ' Bu projede salt okuma yetkin var.'
            : <> Mesajları <GripVertical size={11} className="inline -mt-0.5" /> tutamacından sürükleyerek sıralayabilirsin.</>}
        </p>
      </div>
    </div>
  )
}
