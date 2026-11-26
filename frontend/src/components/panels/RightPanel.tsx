import { useEffect, useState, useCallback } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronRight, Layers, Pencil, Plus, Trash2, X } from 'lucide-react'
import { messagesApi, parametersApi, servicesApi } from '../../api/client'
import type { Component, Interface, Message, MessageDirection, Parameter, Service } from '../../api/types'
import Modal from '../ui/Modal'
import {
  btnGhost, btnPrimary, dashedAdd, iconBtn, iconBtnDanger, inputCls, labelCls,
  sectionLabel, segment, segmentGroup,
} from '../ui/styles'

const PRIMITIVES = [
  'uint8','uint16','uint32','uint64',
  'int8','int16','int32','int64',
  'float','double','bool','string',
]

interface Props {
  projectId: number
  iface: Interface
  components: Component[]
  customTypeNames: string[]
  onClose: () => void
}

export default function RightPanel({ projectId, iface, components, customTypeNames, onClose }: Props) {
  const [services, setServices] = useState<Service[]>([])
  const [messages, setMessages] = useState<Record<number, Message[]>>({})
  const [parameters, setParameters] = useState<Record<number, Parameter[]>>({})
  const [expandedMessages, setExpandedMessages] = useState<Set<number>>(new Set())
  const [collapsedServices, setCollapsedServices] = useState<Set<number>>(new Set())

  const toggleService = (svcId: number) => {
    setCollapsedServices((prev) => {
      const next = new Set(prev)
      next.has(svcId) ? next.delete(svcId) : next.add(svcId)
      return next
    })
  }

  // Modals
  const [addSvcOpen, setAddSvcOpen] = useState(false)
  const [svcName, setSvcName] = useState('')
  const [editSvcCtx, setEditSvcCtx] = useState<Service | null>(null)
  const [editSvcName, setEditSvcName] = useState('')

  const [addMsgCtx, setAddMsgCtx] = useState<{ serviceId: number; direction: MessageDirection } | null>(null)
  const [msgName, setMsgName] = useState('')

  const [addParamCtx, setAddParamCtx] = useState<{ serviceId: number; messageId: number } | null>(null)
  const [paramForm, setParamForm] = useState({
    name: '',
    type_name: 'uint8',
    collection_kind: null as 'list' | 'array' | null,
    array_size: '',
  })

  // Edit message modal
  const [editMsgCtx, setEditMsgCtx] = useState<{ serviceId: number; msg: Message } | null>(null)
  const [editMsgName, setEditMsgName] = useState('')

  // Edit parameter modal
  const [editParamCtx, setEditParamCtx] = useState<{ serviceId: number; messageId: number; param: Parameter } | null>(null)
  const [editParamForm, setEditParamForm] = useState({
    name: '',
    type_name: 'uint8',
    collection_kind: null as 'list' | 'array' | null,
    array_size: '',
  })

  const compA = components.find((c) => c.id === iface.component_a_id)
  const compB = components.find((c) => c.id === iface.component_b_id)

  const loadServices = useCallback(async () => {
    const res = await servicesApi.list(projectId, iface.id)
    setServices(res.data)
    for (const svc of res.data) {
      loadMessages(svc.id)
    }
  }, [projectId, iface.id])

  const loadMessages = async (serviceId: number) => {
    const res = await messagesApi.list(projectId, iface.id, serviceId)
    setMessages((prev) => ({ ...prev, [serviceId]: res.data }))
  }

  const loadParameters = async (serviceId: number, messageId: number) => {
    const res = await parametersApi.list(projectId, iface.id, serviceId, messageId)
    setParameters((prev) => ({ ...prev, [messageId]: res.data }))
  }

  useEffect(() => { loadServices() }, [loadServices])

  const toggleMessage = (msgId: number, svcId: number) => {
    setExpandedMessages((prev) => {
      const next = new Set(prev)
      if (next.has(msgId)) {
        next.delete(msgId)
      } else {
        next.add(msgId)
        loadParameters(svcId, msgId)
      }
      return next
    })
  }

  // --- Handlers ---
  const handleAddService = async () => {
    if (!svcName.trim()) return
    await servicesApi.create(projectId, iface.id, { name: svcName.trim() })
    setAddSvcOpen(false)
    setSvcName('')
    loadServices()
  }

  const handleDeleteService = async (svcId: number) => {
    if (!confirm('Servisi silmek istiyor musunuz?')) return
    await servicesApi.delete(projectId, iface.id, svcId)
    loadServices()
  }

  const handleEditService = async () => {
    if (!editSvcCtx || !editSvcName.trim()) return
    await servicesApi.update(projectId, iface.id, editSvcCtx.id, { name: editSvcName.trim() })
    setEditSvcCtx(null)
    setEditSvcName('')
    loadServices()
  }

  const handleAddMessage = async () => {
    if (!addMsgCtx || !msgName.trim()) return
    await messagesApi.create(projectId, iface.id, addMsgCtx.serviceId, {
      name: msgName.trim(),
      direction: addMsgCtx.direction,
    })
    const sid = addMsgCtx.serviceId
    setAddMsgCtx(null)
    setMsgName('')
    loadMessages(sid)
  }

  const handleDeleteMessage = async (svcId: number, msgId: number) => {
    if (!confirm('Mesajı silmek istiyor musunuz?')) return
    await messagesApi.delete(projectId, iface.id, svcId, msgId)
    loadMessages(svcId)
  }

  const handleAddParameter = async () => {
    if (!addParamCtx || !paramForm.name.trim()) return
    if (paramForm.collection_kind === 'array' && (!paramForm.array_size || parseInt(paramForm.array_size) < 1)) return
    const existing = parameters[addParamCtx.messageId] ?? []
    await parametersApi.create(projectId, iface.id, addParamCtx.serviceId, addParamCtx.messageId, {
      name: paramForm.name.trim(),
      type_name: paramForm.type_name,
      order: existing.length,
      collection_kind: paramForm.collection_kind,
      array_size: paramForm.collection_kind === 'array' ? parseInt(paramForm.array_size) : null,
    })
    loadParameters(addParamCtx.serviceId, addParamCtx.messageId)
    setAddParamCtx(null)
    setParamForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '' })
  }

  const handleDeleteParameter = async (svcId: number, msgId: number, paramId: number) => {
    await parametersApi.delete(projectId, iface.id, svcId, msgId, paramId)
    loadParameters(svcId, msgId)
  }

  const handleEditMessage = async () => {
    if (!editMsgCtx || !editMsgName.trim()) return
    await messagesApi.update(projectId, iface.id, editMsgCtx.serviceId, editMsgCtx.msg.id, { name: editMsgName.trim() })
    const sid = editMsgCtx.serviceId
    setEditMsgCtx(null)
    setEditMsgName('')
    loadMessages(sid)
  }

  const handleEditParameter = async () => {
    if (!editParamCtx || !editParamForm.name.trim()) return
    if (editParamForm.collection_kind === 'array' && (!editParamForm.array_size || parseInt(editParamForm.array_size) < 1)) return
    await parametersApi.update(projectId, iface.id, editParamCtx.serviceId, editParamCtx.messageId, editParamCtx.param.id, {
      name: editParamForm.name.trim(),
      type_name: editParamForm.type_name,
      collection_kind: editParamForm.collection_kind,
      array_size: editParamForm.collection_kind === 'array' ? parseInt(editParamForm.array_size) : null,
    })
    const { serviceId, messageId } = editParamCtx
    setEditParamCtx(null)
    loadParameters(serviceId, messageId)
  }

  const dirLabel = (dir: MessageDirection) =>
    dir === 'A_TO_B'
      ? `${compA?.name ?? 'A'} → ${compB?.name ?? 'B'}`
      : `${compB?.name ?? 'B'} → ${compA?.name ?? 'A'}`

  const openAddMsg = (serviceId: number, direction: MessageDirection) => {
    setAddMsgCtx({ serviceId, direction })
    setMsgName('')
  }

  const typeSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      <optgroup label="Primitifler">
        {PRIMITIVES.map((t) => <option key={t} value={t}>{t}</option>)}
      </optgroup>
      {customTypeNames.length > 0 && (
        <optgroup label="Kullanıcı tanımlı">
          {customTypeNames.map((t) => <option key={t} value={t}>{t}</option>)}
        </optgroup>
      )}
    </select>
  )

  const collectionPicker = (value: 'list' | 'array' | null, onChange: (v: 'list' | 'array' | null) => void) => (
    <div className={segmentGroup}>
      {(['scalar', 'list', 'array'] as const).map((kind) => {
        const v = kind === 'scalar' ? null : kind
        return (
          <button key={kind} type="button" onClick={() => onChange(v)} className={segment(value === v)}>
            {kind === 'scalar' ? 'Tekil' : kind === 'list' ? 'Liste' : 'Dizi'}
          </button>
        )
      })}
    </div>
  )

  const modalActions = (onCancel: () => void, onOk: () => void, okLabel: string) => (
    <div className="flex gap-2 justify-end pt-1">
      <button onClick={onCancel} className={btnGhost}>İptal</button>
      <button onClick={onOk} className={btnPrimary}>{okLabel}</button>
    </div>
  )

  return (
    <>
      <div className="flex flex-col h-full bg-white">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-4 border-b border-edge">
          <div className="min-w-0">
            <p className={sectionLabel}>Arayüz</p>
            <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-ink truncate">{iface.name}</h2>
            <div className="mt-2 flex items-center gap-1.5 text-xs">
              <span className="px-2 py-0.5 rounded-md bg-canvas border border-edge font-medium text-ink">{compA?.name}</span>
              <ArrowLeftRight size={12} className="text-ink-mute" />
              <span className="px-2 py-0.5 rounded-md bg-canvas border border-edge font-medium text-ink">{compB?.name}</span>
            </div>
          </div>
          <button onClick={onClose} title="Kapat" className={`${iconBtn} mt-0.5`}>
            <X size={16} />
          </button>
        </div>

        {/* Services list */}
        <div className="flex-1 p-4 space-y-3">
          {services.length === 0 && (
            <p className="text-sm text-ink-soft px-1">
              Bu arayüzde henüz servis yok. Mesajları gruplamak için bir servis ekle.
            </p>
          )}
          {services.map((svc) => {
            const collapsed = collapsedServices.has(svc.id)
            const count = (messages[svc.id] ?? []).length
            return (
              <div key={svc.id} className="rounded-xl border border-edge bg-white overflow-hidden">
                {/* Service header */}
                <div className={`group flex items-center gap-2 px-3 py-2.5 bg-canvas/70 ${collapsed ? '' : 'border-b border-edge'}`}>
                  <button
                    onClick={() => toggleService(svc.id)}
                    className="flex items-center gap-2 flex-1 min-w-0 text-left"
                  >
                    {collapsed
                      ? <ChevronRight size={14} className="text-ink-mute flex-shrink-0" />
                      : <ChevronDown size={14} className="text-ink-mute flex-shrink-0" />}
                    <Layers size={14} className="text-brand flex-shrink-0" />
                    <span className="text-sm font-semibold text-ink truncate">{svc.name}</span>
                    <span className="text-xs text-ink-mute flex-shrink-0">{count} mesaj</span>
                  </button>
                  <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => { setEditSvcCtx(svc); setEditSvcName(svc.name) }}
                      title="Servisi düzenle"
                      className={iconBtn}
                    >
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => handleDeleteService(svc.id)} title="Servisi sil" className={iconBtnDanger}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Direction sections */}
                {!collapsed && (['A_TO_B', 'B_TO_A'] as MessageDirection[]).map((dir, di) => {
                  const dirMsgs = (messages[svc.id] ?? []).filter((m) => m.direction === dir)
                  const tone = dir === 'A_TO_B'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-100'
                  return (
                    <div key={dir} className={`px-3 pt-3 pb-2.5 ${di === 1 ? 'border-t border-edge/70' : ''}`}>
                      <div className="flex items-center gap-2 mb-1.5 px-1">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${tone}`}>
                          {dirLabel(dir)}
                        </span>
                      </div>

                      {dirMsgs.map((msg) => {
                        const open = expandedMessages.has(msg.id)
                        return (
                          <div key={msg.id}>
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => toggleMessage(msg.id, svc.id)}
                              onKeyDown={(e) => e.key === 'Enter' && toggleMessage(msg.id, svc.id)}
                              className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer
                                         hover:bg-canvas transition-colors text-left group"
                            >
                              {open
                                ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" />
                                : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />}
                              <span className="text-sm font-medium text-ink flex-1 truncate">{msg.name}</span>
                              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={(e) => { e.stopPropagation(); setEditMsgCtx({ serviceId: svc.id, msg }); setEditMsgName(msg.name) }}
                                  title="Mesajı düzenle"
                                  className={iconBtn}
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleDeleteMessage(svc.id, msg.id) }}
                                  title="Mesajı sil"
                                  className={iconBtnDanger}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>

                            {open && (
                              <div className="ml-[22px] mb-1.5 pl-3 border-l border-edge space-y-0.5">
                                {(parameters[msg.id] ?? []).map((p) => (
                                  <div
                                    key={p.id}
                                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-canvas group"
                                  >
                                    <div className="flex items-baseline gap-2 min-w-0 font-mono text-xs">
                                      <span className="text-brand-focus">
                                        {p.collection_kind === 'list'
                                          ? `list<${p.type_name}>`
                                          : p.collection_kind === 'array'
                                          ? `${p.type_name}[${p.array_size}]`
                                          : p.type_name}
                                      </span>
                                      <span className="text-ink truncate">{p.name}</span>
                                    </div>
                                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                      <button
                                        onClick={() => {
                                          setEditParamCtx({ serviceId: svc.id, messageId: msg.id, param: p })
                                          setEditParamForm({
                                            name: p.name,
                                            type_name: p.type_name,
                                            collection_kind: p.collection_kind,
                                            array_size: p.array_size == null ? '' : String(p.array_size),
                                          })
                                        }}
                                        title="Parametreyi düzenle"
                                        className={iconBtn}
                                      >
                                        <Pencil size={11} />
                                      </button>
                                      <button
                                        onClick={() => handleDeleteParameter(svc.id, msg.id, p.id)}
                                        title="Parametreyi sil"
                                        className={iconBtnDanger}
                                      >
                                        <Trash2 size={11} />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                                {(parameters[msg.id] ?? []).length === 0 && (
                                  <p className="px-2 py-1 text-xs text-ink-mute">Parametre yok.</p>
                                )}
                                <button
                                  onClick={() => {
                                    setAddParamCtx({ serviceId: svc.id, messageId: msg.id })
                                    setParamForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '' })
                                  }}
                                  className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-ink-mute
                                             hover:text-brand-focus transition-colors"
                                >
                                  <Plus size={11} /> Parametre ekle
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}

                      <button
                        onClick={() => openAddMsg(svc.id, dir)}
                        className={`${dashedAdd} mt-1.5 h-8 text-xs font-medium`}
                      >
                        <Plus size={12} /> Mesaj ekle
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}

          <button
            onClick={() => { setAddSvcOpen(true); setSvcName('') }}
            className={`${dashedAdd} h-10 text-sm font-medium`}
          >
            <Plus size={14} /> Servis ekle
          </button>
        </div>
      </div>

      {/* Add Service Modal */}
      <Modal tone="light" open={addSvcOpen} onClose={() => setAddSvcOpen(false)} title="Servis ekle">
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Servis adı</label>
            <input
              autoFocus
              placeholder="Örn. MotionService"
              value={svcName}
              onChange={(e) => setSvcName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddService()}
              className={inputCls}
            />
          </div>
          {modalActions(() => setAddSvcOpen(false), handleAddService, 'Ekle')}
        </div>
      </Modal>

      <Modal tone="light" open={!!editSvcCtx} onClose={() => { setEditSvcCtx(null); setEditSvcName('') }} title="Servisi düzenle">
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Servis adı</label>
            <input
              autoFocus
              value={editSvcName}
              onChange={(e) => setEditSvcName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleEditService()}
              className={inputCls}
            />
          </div>
          {modalActions(() => { setEditSvcCtx(null); setEditSvcName('') }, handleEditService, 'Kaydet')}
        </div>
      </Modal>

      {/* Add Message Modal */}
      <Modal tone="light" open={!!addMsgCtx} onClose={() => setAddMsgCtx(null)} title="Mesaj ekle">
        <div className="space-y-5">
          {addMsgCtx && (
            <p className="text-sm text-ink-soft -mt-2">
              Yön: <span className="font-medium text-ink">{dirLabel(addMsgCtx.direction)}</span>
            </p>
          )}
          <div>
            <label className={labelCls}>Mesaj adı</label>
            <input
              autoFocus
              placeholder="Örn. setVelocity"
              value={msgName}
              onChange={(e) => setMsgName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddMessage()}
              className={inputCls}
            />
          </div>
          {modalActions(() => setAddMsgCtx(null), handleAddMessage, 'Ekle')}
        </div>
      </Modal>

      {/* Add Parameter Modal */}
      <Modal tone="light" open={!!addParamCtx} onClose={() => setAddParamCtx(null)} title="Parametre ekle">
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Parametre adı</label>
            <input
              autoFocus
              placeholder="Örn. linear"
              value={paramForm.name}
              onChange={(e) => setParamForm({ ...paramForm, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && handleAddParameter()}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Tip</label>
            {typeSelect(paramForm.type_name, (v) => setParamForm({ ...paramForm, type_name: v }))}
          </div>
          <div>
            <label className={labelCls}>Koleksiyon</label>
            {collectionPicker(paramForm.collection_kind, (v) => setParamForm({ ...paramForm, collection_kind: v, array_size: '' }))}
          </div>
          {paramForm.collection_kind === 'array' && (
            <div>
              <label className={labelCls}>Boyut</label>
              <input
                type="number"
                min="1"
                placeholder="Örn. 8"
                value={paramForm.array_size}
                onChange={(e) => setParamForm({ ...paramForm, array_size: e.target.value })}
                className={inputCls}
              />
            </div>
          )}
          {modalActions(() => setAddParamCtx(null), handleAddParameter, 'Ekle')}
        </div>
      </Modal>

      {/* Edit Message Modal */}
      <Modal tone="light" open={editMsgCtx !== null} onClose={() => setEditMsgCtx(null)} title="Mesajı düzenle">
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Mesaj adı</label>
            <input
              autoFocus
              value={editMsgName}
              onChange={(e) => setEditMsgName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleEditMessage()}
              className={inputCls}
            />
          </div>
          {modalActions(() => setEditMsgCtx(null), handleEditMessage, 'Kaydet')}
        </div>
      </Modal>

      {/* Edit Parameter Modal */}
      <Modal tone="light" open={editParamCtx !== null} onClose={() => setEditParamCtx(null)} title="Parametreyi düzenle">
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Parametre adı</label>
            <input
              autoFocus
              value={editParamForm.name}
              onChange={(e) => setEditParamForm({ ...editParamForm, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && handleEditParameter()}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Tip</label>
            {typeSelect(editParamForm.type_name, (v) => setEditParamForm({ ...editParamForm, type_name: v }))}
          </div>
          <div>
            <label className={labelCls}>Koleksiyon</label>
            {collectionPicker(editParamForm.collection_kind, (v) => setEditParamForm({ ...editParamForm, collection_kind: v, array_size: '' }))}
          </div>
          {editParamForm.collection_kind === 'array' && (
            <div>
              <label className={labelCls}>Boyut</label>
              <input
                type="number"
                min="1"
                placeholder="Örn. 8"
                value={editParamForm.array_size}
                onChange={(e) => setEditParamForm({ ...editParamForm, array_size: e.target.value })}
                className={inputCls}
              />
            </div>
          )}
          {modalActions(() => setEditParamCtx(null), handleEditParameter, 'Kaydet')}
        </div>
      </Modal>
    </>
  )
}
