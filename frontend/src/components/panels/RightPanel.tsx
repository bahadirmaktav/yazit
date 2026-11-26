import { useEffect, useState, useCallback } from 'react'
import { X, ChevronDown, ChevronRight, Plus, Trash2, Pencil } from 'lucide-react'
import { messagesApi, parametersApi, servicesApi } from '../../api/client'
import type { Component, Interface, Message, MessageDirection, Parameter, Service } from '../../api/types'
import Modal from '../ui/Modal'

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

  const typeOptions = [...PRIMITIVES, ...customTypeNames]

  const openAddMsg = (serviceId: number, direction: MessageDirection) => {
    setAddMsgCtx({ serviceId, direction })
    setMsgName('')
  }

  return (
    <>
      <div className="flex flex-col h-full bg-surface-raised overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-surface-border">
          <div className="min-w-0 flex-1 text-center">
            <p className="text-xs text-slate-400 uppercase tracking-wide truncate">
              ARAYÜZ : <span className="text-white">{iface.name}</span>
            </p>
            <p className="text-xs text-slate-500 truncate">{compA?.name} ↔ {compB?.name}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors ml-2 flex-shrink-0">
            <X size={16} />
          </button>
        </div>

        {/* Services list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {services.map((svc) => (
            <div
              key={svc.id}
              className="bg-surface border border-surface-border rounded-lg"
            >
              {/* Service header */}
              <div className="px-3 py-2 border-b border-surface-border flex items-center justify-between">
                <button
                  onClick={() => toggleService(svc.id)}
                  className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                >
                  {collapsedServices.has(svc.id)
                    ? <ChevronRight size={12} className="text-slate-400 flex-shrink-0" />
                    : <ChevronDown size={12} className="text-slate-400 flex-shrink-0" />}
                  <span className="text-sm font-medium text-white truncate">{svc.name}</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => { setEditSvcCtx(svc); setEditSvcName(svc.name) }}
                    className="text-slate-500 hover:text-primary transition-colors flex-shrink-0"
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    onClick={() => handleDeleteService(svc.id)}
                    className="text-slate-600 hover:text-red-400 transition-colors flex-shrink-0"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {/* Direction sections */}
              {!collapsedServices.has(svc.id) && (['A_TO_B', 'B_TO_A'] as MessageDirection[]).map((dir) => {
                const dirMsgs = (messages[svc.id] ?? []).filter((m) => m.direction === dir)
                return (
                  <div key={dir} className="px-2 pt-2 pb-1">
                    <p className="text-xs text-slate-500 px-1 mb-1">{dirLabel(dir)}</p>

                    {dirMsgs.map((msg) => (
                      <div key={msg.id} className="rounded-md">
                        <button
                          onClick={() => toggleMessage(msg.id, svc.id)}
                          className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md
                                     hover:bg-surface-border transition-colors text-left group"
                        >
                          {expandedMessages.has(msg.id)
                            ? <ChevronDown size={12} className="text-slate-400 flex-shrink-0" />
                            : <ChevronRight size={12} className="text-slate-400 flex-shrink-0" />}
                          <span className="text-sm text-slate-200 flex-1">{msg.name}</span>
                          <button
                            onClick={(e) => { e.stopPropagation(); setEditMsgCtx({ serviceId: svc.id, msg }); setEditMsgName(msg.name) }}
                            className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-primary transition-all mr-1"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleDeleteMessage(svc.id, msg.id) }}
                            className="opacity-0 group-hover:opacity-100 text-slate-600 hover:text-red-400 transition-all"
                          >
                            <Trash2 size={11} />
                          </button>
                        </button>

                        {expandedMessages.has(msg.id) && (
                          <div className="ml-5 mb-1 space-y-0.5">
                            {(parameters[msg.id] ?? []).map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between px-2 py-1 rounded
                                           hover:bg-surface-border group"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-xs text-primary font-mono">
                                    {p.collection_kind === 'list'
                                      ? `list<${p.type_name}>`
                                      : p.collection_kind === 'array'
                                      ? `${p.type_name}[${p.array_size}]`
                                      : p.type_name}
                                  </span>
                                  <span className="text-xs text-slate-300 truncate">{p.name}</span>
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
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
                                    className="text-slate-500 hover:text-primary transition-colors"
                                  >
                                    <Pencil size={11} />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteParameter(svc.id, msg.id, p.id)}
                                    className="text-slate-500 hover:text-red-400 transition-colors"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </div>
                            ))}
                            <button
                              onClick={() => {
                                setAddParamCtx({ serviceId: svc.id, messageId: msg.id })
                                setParamForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '' })
                              }}
                              className="flex items-center gap-1 px-2 py-0.5 text-xs text-slate-500
                                         hover:text-primary transition-colors"
                            >
                              <Plus size={10} /> parametre ekle
                            </button>
                          </div>
                        )}
                      </div>
                    ))}

                    <button
                      onClick={() => openAddMsg(svc.id, dir)}
                      className="w-full flex items-center justify-center gap-1 mt-1 py-1 rounded-md
                                 border border-dashed border-surface-border text-slate-600
                                 hover:text-primary hover:border-primary transition-colors text-xs"
                    >
                      <Plus size={11} /> Mesaj Ekle
                    </button>
                  </div>
                )
              })}
            </div>
          ))}

          <button
            onClick={() => { setAddSvcOpen(true); setSvcName('') }}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border
                       border-dashed border-surface-border text-slate-500 hover:text-primary
                       hover:border-primary transition-colors text-sm"
          >
            <Plus size={14} /> Servis Ekle
          </button>
        </div>
      </div>

      {/* Add Service Modal */}
      <Modal open={addSvcOpen} onClose={() => setAddSvcOpen(false)} title="Servis Ekle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Servis adı"
            value={svcName}
            onChange={(e) => setSvcName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddService()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end pt-1">
            <button onClick={() => setAddSvcOpen(false)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddService} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
        </div>
      </Modal>

      <Modal open={!!editSvcCtx} onClose={() => { setEditSvcCtx(null); setEditSvcName('') }} title="Servis Duzenle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Servis adı"
            value={editSvcName}
            onChange={(e) => setEditSvcName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleEditService()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end pt-1">
            <button onClick={() => { setEditSvcCtx(null); setEditSvcName('') }} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleEditService} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Kaydet</button>
          </div>
        </div>
      </Modal>

      {/* Add Message Modal */}
      <Modal
        open={!!addMsgCtx}
        onClose={() => setAddMsgCtx(null)}
        title={addMsgCtx ? `Mesaj Ekle — ${dirLabel(addMsgCtx.direction)}` : 'Mesaj Ekle'}
      >
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Mesaj adı"
            value={msgName}
            onChange={(e) => setMsgName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddMessage()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddMsgCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddMessage} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
        </div>
      </Modal>

      {/* Add Parameter Modal */}
      <Modal open={!!addParamCtx} onClose={() => setAddParamCtx(null)} title="Parametre Ekle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Parametre adı"
            value={paramForm.name}
            onChange={(e) => setParamForm({ ...paramForm, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && handleAddParameter()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div>
            <p className="text-xs text-slate-400 mb-1">Tip</p>
            <select
              value={paramForm.type_name}
              onChange={(e) => setParamForm({ ...paramForm, type_name: e.target.value })}
              className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                         text-white focus:outline-none focus:border-primary text-sm"
            >
              <optgroup label="Primitifler">
                {PRIMITIVES.map((t) => <option key={t} value={t}>{t}</option>)}
              </optgroup>
              {customTypeNames.length > 0 && (
                <optgroup label="Kullanıcı Tanımlı">
                  {customTypeNames.map((t) => <option key={t} value={t}>{t}</option>)}
                </optgroup>
              )}
            </select>
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1.5">Koleksiyon</p>
            <div className="flex gap-4">
              {(['scalar', 'list', 'array'] as const).map((kind) => (
                <label key={kind} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="collection_kind"
                    checked={paramForm.collection_kind === (kind === 'scalar' ? null : kind)}
                    onChange={() => setParamForm({ ...paramForm, collection_kind: kind === 'scalar' ? null : kind, array_size: '' })}
                    className="accent-primary"
                  />
                  <span className="text-xs text-slate-300">{kind}</span>
                </label>
              ))}
            </div>
          </div>
          {paramForm.collection_kind === 'array' && (
            <div>
              <p className="text-xs text-slate-400 mb-1">Boyut</p>
              <input
                type="number"
                min="1"
                placeholder="Örn: 8"
                value={paramForm.array_size}
                onChange={(e) => setParamForm({ ...paramForm, array_size: e.target.value })}
                className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                           text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
              />
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddParamCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddParameter} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
        </div>
      </Modal>

      {/* Edit Message Modal */}
      <Modal
        open={editMsgCtx !== null}
        onClose={() => setEditMsgCtx(null)}
        title="Mesajı Düzenle"
      >
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Mesaj adı"
            value={editMsgName}
            onChange={(e) => setEditMsgName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleEditMessage()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditMsgCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleEditMessage} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Kaydet</button>
          </div>
        </div>
      </Modal>

      {/* Edit Parameter Modal */}
      <Modal open={editParamCtx !== null} onClose={() => setEditParamCtx(null)} title="Parametreyi Düzenle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Parametre adı"
            value={editParamForm.name}
            onChange={(e) => setEditParamForm({ ...editParamForm, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && handleEditParameter()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div>
            <p className="text-xs text-slate-400 mb-1">Tip</p>
            <select
              value={editParamForm.type_name}
              onChange={(e) => setEditParamForm({ ...editParamForm, type_name: e.target.value })}
              className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                         text-white focus:outline-none focus:border-primary text-sm"
            >
              <optgroup label="Primitifler">
                {PRIMITIVES.map((t) => <option key={t} value={t}>{t}</option>)}
              </optgroup>
              {customTypeNames.length > 0 && (
                <optgroup label="Kullanıcı Tanımlı">
                  {customTypeNames.map((t) => <option key={t} value={t}>{t}</option>)}
                </optgroup>
              )}
            </select>
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1.5">Koleksiyon</p>
            <div className="flex gap-4">
              {(['scalar', 'list', 'array'] as const).map((kind) => (
                <label key={kind} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="edit_collection_kind"
                    checked={editParamForm.collection_kind === (kind === 'scalar' ? null : kind)}
                    onChange={() => setEditParamForm({ ...editParamForm, collection_kind: kind === 'scalar' ? null : kind, array_size: '' })}
                    className="accent-primary"
                  />
                  <span className="text-xs text-slate-300">{kind}</span>
                </label>
              ))}
            </div>
          </div>
          {editParamForm.collection_kind === 'array' && (
            <div>
              <p className="text-xs text-slate-400 mb-1">Boyut</p>
              <input
                type="number"
                min="1"
                placeholder="Örn: 8"
                value={editParamForm.array_size}
                onChange={(e) => setEditParamForm({ ...editParamForm, array_size: e.target.value })}
                className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                           text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
              />
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditParamCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleEditParameter} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Kaydet</button>
          </div>
        </div>
      </Modal>
    </>
  )
}
