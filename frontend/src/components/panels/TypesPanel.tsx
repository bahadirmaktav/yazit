import { useEffect, useRef, useState } from 'react'
import { Braces, ChevronDown, ChevronRight, ChevronUp, Maximize2, Minimize2, Pencil, Plus, Trash2 } from 'lucide-react'
import { typesApi } from '../../api/client'
import type { CustomType, CustomTypeKind } from '../../api/types'
import Modal from '../ui/Modal'
import {
  PANEL_TONE, btnDanger, btnGhost, btnPrimary, iconBtn, iconBtnDanger, inputCls, labelCls,
  panelLabel, panelTile, sectionLabel, segment, segmentGroup,
} from '../ui/styles'

type CollectionKind = 'list' | 'array' | null

interface Props {
  projectId: number
  types: CustomType[]
  onChanged: () => void
  /** normal: yeniden boyutlanabilir · min: yalnızca başlık · max: sol sütunun tamamı */
  mode: TypesPanelMode
  onModeChange: (mode: TypesPanelMode) => void
}

export type TypesPanelMode = 'normal' | 'min' | 'max'

const MIN_TYPES_H = 80

const panelCtrl =
  'w-7 h-7 rounded-md flex items-center justify-center text-violet-700/70 hover:text-violet-700 hover:bg-violet-500/10 transition-colors'
const MAX_TYPES_H = 440

const ENUM_BASE_TYPES = ['uint8', 'uint16', 'uint32', 'uint64', 'int8', 'int16', 'int32', 'int64']
const BITFIELD_BASE_TYPES = ['uint8', 'uint16', 'uint32', 'uint64']
const BITFIELD_BIT_MAX: Record<string, number> = { uint8: 8, uint16: 16, uint32: 32, uint64: 64 }

const PRIMITIVES = [
  'uint8','uint16','uint32','uint64',
  'int8','int16','int32','int64',
  'float','double','bool','string',
]

export default function TypesPanel({ projectId, types, onChanged, mode, onModeChange }: Props) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [contentHeight, setContentHeight] = useState(180)
  const isResizing = useRef(false)
  const dragStartY = useRef(0)
  const dragStartH = useRef(180)

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!isResizing.current) return
      const delta = dragStartY.current - e.clientY
      setContentHeight(Math.max(MIN_TYPES_H, Math.min(MAX_TYPES_H, dragStartH.current + delta)))
    }
    const onUp = () => {
      if (isResizing.current) {
        isResizing.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp) }
  }, [])

  const startResize = (e: React.MouseEvent) => {
    isResizing.current = true
    dragStartY.current = e.clientY
    dragStartH.current = contentHeight
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    e.preventDefault()
  }

  // Add type modal
  const [addTypeOpen, setAddTypeOpen] = useState(false)
  const [typeForm, setTypeForm] = useState({ name: '', kind: 'STRUCT' as CustomTypeKind, base_type: 'uint8' })

  // Edit type modal
  const [editTypeCtx, setEditTypeCtx] = useState<CustomType | null>(null)
  const [editTypeName, setEditTypeName] = useState('')

  // Delete type confirm modal
  const [deleteConfirmType, setDeleteConfirmType] = useState<CustomType | null>(null)

  // Add field modal
  const [addFieldCtx, setAddFieldCtx] = useState<{ typeId: number; kind: CustomTypeKind } | null>(null)
  const [fieldForm, setFieldForm] = useState({
    name: '', type_name: 'uint8', int_value: '', default_value: '0',
    collection_kind: null as CollectionKind, array_size: '', bit_width: '',
  })

  // Edit field modal
  const [editFieldCtx, setEditFieldCtx] = useState<{ typeId: number; fieldId: number; kind: CustomTypeKind } | null>(null)
  const [editFieldForm, setEditFieldForm] = useState({
    name: '', type_name: 'uint8', int_value: '', default_value: '0',
    collection_kind: null as CollectionKind, array_size: '', bit_width: '',
  })

  const toggle = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const handleCreateType = async () => {
    if (!typeForm.name.trim()) return
    await typesApi.create(projectId, {
      name: typeForm.name.trim(),
      kind: typeForm.kind,
      base_type: (typeForm.kind === 'ENUM' || typeForm.kind === 'BITFIELD') ? typeForm.base_type : undefined,
    })
    setAddTypeOpen(false)
    setTypeForm({ name: '', kind: 'STRUCT', base_type: 'uint8' })
    onChanged()
  }

  const handleDeleteType = async () => {
    if (!deleteConfirmType) return
    await typesApi.delete(projectId, deleteConfirmType.id)
    setDeleteConfirmType(null)
    onChanged()
  }

  const handleEditType = async () => {
    if (!editTypeCtx || !editTypeName.trim()) return
    await typesApi.update(projectId, editTypeCtx.id, editTypeName.trim())
    setEditTypeCtx(null)
    onChanged()
  }

  const INT_TYPES = ['uint8','uint16','uint32','uint64','int8','int16','int32','int64']

  const defaultForType = (typeName: string): string => {
    if (INT_TYPES.includes(typeName)) return '0'
    if (typeName === 'float' || typeName === 'double') return '0.0'
    if (typeName === 'bool') return 'false'
    if (typeName === 'string') return '""'
    const enumType = types.find((t) => t.name === typeName && t.kind === 'ENUM')
    if (enumType && enumType.fields.length > 0) return `${enumType.name}::${enumType.fields[0].name}`
    return ''
  }

  const isStructTypeName = (typeName: string) =>
    types.some((t) => t.name === typeName && t.kind === 'STRUCT')

  const isEnumTypeName = (typeName: string) =>
    types.some((t) => t.name === typeName && t.kind === 'ENUM')

  const renderEditFieldForm = () => {
    if (editFieldCtx?.kind === 'STRUCT') {
      return (
        <StructFieldForm
          form={editFieldForm}
          onChange={setEditFieldForm}
          types={types}
          currentTypeId={editFieldCtx.typeId}
          defaultForType={defaultForType}
          isStructTypeName={isStructTypeName}
          isEnumTypeName={isEnumTypeName}
        />
      )
    }
    if (editFieldCtx?.kind === 'BITFIELD') {
      return (
        <BitfieldFieldForm
          form={editFieldForm}
          onChange={setEditFieldForm}
          currentType={types.find((t) => t.id === editFieldCtx.typeId)}
        />
      )
    }
    return (
      <div>
        <label className={labelCls}>Tamsayı değer</label>
        <input
          type="number"
          value={editFieldForm.int_value}
          onChange={(e) => setEditFieldForm({ ...editFieldForm, int_value: e.target.value })}
          className={inputCls}
        />
      </div>
    )
  }

  const renderFieldContent = (ct: import('../../api/types').CustomType, f: import('../../api/types').TypeField) => {
    if (ct.kind === 'STRUCT') {
      return (
        <>
          <span className="text-brand-focus">
            {(() => {
              if (f.collection_kind === 'list') return `list<${f.type_name}>`
              if (f.collection_kind === 'array') return `${f.type_name}[${f.array_size}]`
              return f.type_name
            })()}
          </span>{' '}
          <span className="text-ink">{f.name}</span>
          {f.collection_kind == null && !isStructTypeName(f.type_name ?? '') && (
            f.default_value
              ? <span className="text-ink-mute"> = {f.default_value}</span>
              : <span className="text-ink-mute/60"> = —</span>
          )}
        </>
      )
    }
    if (ct.kind === 'BITFIELD') {
      return (
        <>
          <span className="text-ink">{f.name}</span>
          <span className="text-ink-mute"> : {f.bit_width ?? '?'}</span>
        </>
      )
    }
    return (
      <>
        <span className="text-ink">{f.name}</span>
        <span className="text-ink-mute"> = {f.int_value}</span>
      </>
    )
  }

  const handleAddField = async () => {
    if (!addFieldCtx || !fieldForm.name.trim()) return
    const existing = types.find((t) => t.id === addFieldCtx.typeId)?.fields ?? []
    if (addFieldCtx.kind === 'BITFIELD') {
      const bw = Number.parseInt(fieldForm.bit_width)
      if (!fieldForm.bit_width || bw < 1) return
      await typesApi.createField(projectId, addFieldCtx.typeId, { name: fieldForm.name.trim(), bit_width: bw, order: existing.length })
    } else if (addFieldCtx.kind === 'STRUCT') {
      if (fieldForm.collection_kind === 'array' && (!fieldForm.array_size || Number.parseInt(fieldForm.array_size) < 1)) return
      const isScalar = fieldForm.collection_kind === null
      const showDefault = isScalar && !isStructTypeName(fieldForm.type_name)
      await typesApi.createField(projectId, addFieldCtx.typeId, {
        name: fieldForm.name.trim(),
        type_name: fieldForm.type_name,
        collection_kind: fieldForm.collection_kind,
        array_size: fieldForm.collection_kind === 'array' ? Number.parseInt(fieldForm.array_size) : null,
        default_value: showDefault ? (fieldForm.default_value || null) : null,
        order: existing.length,
      })
    } else {
      await typesApi.createField(projectId, addFieldCtx.typeId, { name: fieldForm.name.trim(), int_value: Number.parseInt(fieldForm.int_value) || existing.length, order: existing.length })
    }
    setAddFieldCtx(null)
    setFieldForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '', int_value: '', default_value: '0', bit_width: '' })
    onChanged()
  }

  const handleDeleteField = async (typeId: number, fieldId: number) => {
    await typesApi.deleteField(projectId, typeId, fieldId)
    onChanged()
  }

  const handleEditField = async () => {
    if (!editFieldCtx) return
    const { typeId, fieldId, kind } = editFieldCtx
    if (kind === 'BITFIELD') {
      const bw = Number.parseInt(editFieldForm.bit_width)
      if (!editFieldForm.bit_width || bw < 1) return
      await typesApi.updateField(projectId, typeId, fieldId, { name: editFieldForm.name.trim(), bit_width: bw })
    } else if (kind === 'STRUCT') {
      if (editFieldForm.collection_kind === 'array' && (!editFieldForm.array_size || Number.parseInt(editFieldForm.array_size) < 1)) return
      const isScalar = editFieldForm.collection_kind === null
      const showDefault = isScalar && !isStructTypeName(editFieldForm.type_name)
      await typesApi.updateField(projectId, typeId, fieldId, {
        name: editFieldForm.name.trim(),
        type_name: editFieldForm.type_name,
        collection_kind: editFieldForm.collection_kind,
        array_size: editFieldForm.collection_kind === 'array' ? Number.parseInt(editFieldForm.array_size) : null,
        default_value: showDefault ? (editFieldForm.default_value || null) : null,
      })
    } else {
      await typesApi.updateField(projectId, typeId, fieldId, { name: editFieldForm.name.trim(), int_value: Number.parseInt(editFieldForm.int_value) || 0 })
    }
    setEditFieldCtx(null)
    onChanged()
  }

  const KIND_LABEL = { STRUCT: 'struct', ENUM: 'enum', BITFIELD: 'bitfield' } as const
  const KIND_TONE = {
    STRUCT: 'bg-sky-50 text-sky-700 border-sky-100',
    ENUM: 'bg-amber-50 text-amber-700 border-amber-100',
    BITFIELD: 'bg-violet-50 text-violet-700 border-violet-100',
  } as const

  const modalActions = (onCancel: () => void, onOk: () => void, okLabel: string) => (
    <div className="flex gap-2 justify-end pt-1">
      <button onClick={onCancel} className={btnGhost}>İptal</button>
      <button onClick={onOk} className={btnPrimary}>{okLabel}</button>
    </div>
  )

  return (
    <>
      <div className={`bg-white ${mode === 'max' ? 'flex-1 min-h-0 flex flex-col' : 'flex-shrink-0'}`}>
        <div className="relative h-px bg-edge group flex-shrink-0">
          <div
            onMouseDown={mode === 'normal' ? startResize : undefined}
            hidden={mode !== 'normal'}
            className="absolute inset-x-0 -top-1 -bottom-1 z-20 cursor-row-resize
                       group-hover:bg-brand-focus/30 transition-colors"
          />
        </div>
        {/* Header */}
        <div className={`flex items-center gap-2 px-5 pr-3 h-12 flex-shrink-0 ${PANEL_TONE.violet.head}`}>
          <h4 className="flex items-center gap-2.5">
            <span className={`${panelTile} ${PANEL_TONE.violet.tile}`}><Braces size={13} /></span>
            <span className={`${panelLabel} ${PANEL_TONE.violet.label}`}>
              Tipler <span className="font-medium opacity-70">· {types.length}</span>
            </span>
          </h4>
          <button
            onClick={() => { setAddTypeOpen(true); setTypeForm({ name: '', kind: 'STRUCT', base_type: 'uint8' }) }}
            className="ml-auto flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium text-violet-700
                       bg-white border border-violet-500/20 hover:bg-violet-50 transition-colors"
          >
            <Plus size={12} /> Tip ekle
          </button>
          <div className="flex items-center gap-0.5 pl-1.5 ml-1 border-l border-violet-500/15">
            {mode === 'min' ? (
              <button onClick={() => onModeChange('normal')} title="Geri yükle" className={panelCtrl}>
                <ChevronUp size={15} />
              </button>
            ) : (
              <button onClick={() => onModeChange('min')} title="Küçült" className={panelCtrl}>
                <ChevronDown size={15} />
              </button>
            )}
            {mode === 'max' ? (
              <button onClick={() => onModeChange('normal')} title="Geri yükle" className={panelCtrl}>
                <Minimize2 size={13} />
              </button>
            ) : (
              <button onClick={() => onModeChange('max')} title="Büyüt" className={panelCtrl}>
                <Maximize2 size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Two-column content */}
        <div
          style={mode === 'normal' ? { height: contentHeight } : undefined}
          className={`flex overflow-hidden ${mode === 'max' ? 'flex-1 min-h-0' : ''} ${mode === 'min' ? 'hidden' : ''}`}
        >
          {/* Left: Custom types */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5 min-w-0">
            {types.length === 0 && (
              <p className="text-xs text-ink-mute px-1 py-1">
                Henüz tip tanımlanmadı. Struct, enum veya bitfield ekleyebilirsin.
              </p>
            )}
            {types.map((ct) => (
              <div key={ct.id} className="rounded-lg border border-edge bg-white">
                {/* Type header */}
                <div className="flex items-center rounded-lg hover:bg-canvas transition-colors group">
                  <button
                    onClick={() => toggle(ct.id)}
                    className="flex items-center gap-2 flex-1 min-w-0 px-2.5 py-1.5 text-left"
                  >
                    {expanded.has(ct.id)
                      ? <ChevronDown size={13} className="text-ink-mute flex-shrink-0" />
                      : <ChevronRight size={13} className="text-ink-mute flex-shrink-0" />}
                    <span className={`px-1.5 py-px rounded border font-mono text-[10px] font-medium flex-shrink-0 ${KIND_TONE[ct.kind]}`}>
                      {KIND_LABEL[ct.kind]}
                    </span>
                    <span className="text-sm font-medium text-ink truncate">{ct.name}</span>
                    {(ct.kind === 'ENUM' || ct.kind === 'BITFIELD') && (
                      <span className="font-mono text-[11px] text-ink-mute flex-shrink-0">: {ct.base_type ?? 'uint8'}</span>
                    )}
                    {ct.kind === 'BITFIELD' && (() => {
                      const used = ct.fields.reduce((s, f) => s + (f.bit_width ?? 0), 0)
                      const max = BITFIELD_BIT_MAX[ct.base_type ?? 'uint8'] ?? 8
                      return (
                        <span className={`font-mono text-[10px] flex-shrink-0 ${used > max ? 'text-rose-600' : 'text-ink-mute'}`}>
                          [{used}/{max}b]
                        </span>
                      )
                    })()}
                  </button>
                  <div className="flex items-center gap-0.5 pr-1.5 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                    <button onClick={() => { setEditTypeCtx(ct); setEditTypeName(ct.name) }} title="Tipi düzenle" className={iconBtn}>
                      <Pencil size={12} />
                    </button>
                    <button onClick={() => setDeleteConfirmType(ct)} title="Tipi sil" className={iconBtnDanger}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {/* Fields */}
                {expanded.has(ct.id) && (
                  <div className="ml-[22px] mr-2 mb-2 pl-3 border-l border-edge space-y-0.5">
                    {ct.fields.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-canvas group"
                      >
                        <div className="text-xs font-mono min-w-0 flex-1 leading-snug truncate">
                          {renderFieldContent(ct, f)}
                        </div>
                        <div className="flex items-center gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => {
                              setEditFieldCtx({ typeId: ct.id, fieldId: f.id, kind: ct.kind })
                              setEditFieldForm({
                                name: f.name,
                                type_name: f.type_name ?? 'uint8',
                                int_value: String(f.int_value ?? ''),
                                default_value: f.default_value ?? defaultForType(f.type_name ?? 'uint8'),
                                collection_kind: f.collection_kind ?? null,
                                array_size: f.array_size == null ? '' : String(f.array_size),
                                bit_width: f.bit_width != null ? String(f.bit_width) : '',
                              })
                            }}
                            title="Düzenle"
                            className={iconBtn}
                          >
                            <Pencil size={11} />
                          </button>
                          <button onClick={() => handleDeleteField(ct.id, f.id)} title="Sil" className={iconBtnDanger}>
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        setAddFieldCtx({ typeId: ct.id, kind: ct.kind })
                        setFieldForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '', int_value: '', default_value: '0', bit_width: '' })
                      }}
                      className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-ink-mute hover:text-brand-focus transition-colors"
                    >
                      <Plus size={11} /> {({ STRUCT: 'Alan ekle', BITFIELD: 'Bit alanı ekle', ENUM: 'Değer ekle' } as const)[ct.kind]}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Right: Primitive types (readonly) */}
          <div className="w-32 flex-shrink-0 border-l border-edge bg-canvas/60 overflow-y-auto py-3">
            <p className={`${sectionLabel} px-3 pb-1.5`}>Primitifler</p>
            {PRIMITIVES.map((p) => (
              <span key={p} className="block text-xs font-mono text-ink-soft px-3 py-0.5 truncate" title={p}>
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Add Type Modal */}
      <Modal tone="light" open={addTypeOpen} onClose={() => setAddTypeOpen(false)} title="Tip ekle">
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Tip adı</label>
            <input
              autoFocus
              placeholder="Örn. Pose"
              value={typeForm.name}
              onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateType()}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Tür</label>
            <div className={segmentGroup}>
              {(['STRUCT', 'ENUM', 'BITFIELD'] as CustomTypeKind[]).map((k) => (
                <button key={k} type="button" onClick={() => setTypeForm({ ...typeForm, kind: k })} className={segment(typeForm.kind === k)}>
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          {(typeForm.kind === 'ENUM' || typeForm.kind === 'BITFIELD') && (
            <div>
              <label className={labelCls}>Temel tip</label>
              <select
                value={typeForm.base_type}
                onChange={(e) => setTypeForm({ ...typeForm, base_type: e.target.value })}
                className={inputCls}
              >
                {(typeForm.kind === 'BITFIELD' ? BITFIELD_BASE_TYPES : ENUM_BASE_TYPES).map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          )}
          {modalActions(() => setAddTypeOpen(false), handleCreateType, 'Oluştur')}
        </div>
      </Modal>

      {/* Edit Type Modal */}
      <Modal tone="light" open={!!editTypeCtx} onClose={() => setEditTypeCtx(null)} title="Tipi düzenle">
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Tip adı</label>
            <input
              autoFocus
              value={editTypeName}
              onChange={(e) => setEditTypeName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleEditType()}
              className={inputCls}
            />
          </div>
          {modalActions(() => setEditTypeCtx(null), handleEditType, 'Kaydet')}
        </div>
      </Modal>

      {/* Delete Type Confirm Modal */}
      <Modal tone="light" open={!!deleteConfirmType} onClose={() => setDeleteConfirmType(null)} title="Tipi sil">
        <div className="space-y-5">
          <p className="text-sm leading-6 text-ink-soft">
            <span className="font-mono font-medium text-ink">{deleteConfirmType?.name}</span> tipini silmek
            istediğinden emin misin? Bu işlem geri alınamaz.
          </p>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setDeleteConfirmType(null)} className={btnGhost}>İptal</button>
            <button onClick={handleDeleteType} className={btnDanger}>Sil</button>
          </div>
        </div>
      </Modal>

      {/* Edit Field Modal */}
      <Modal
        tone="light"
        open={!!editFieldCtx}
        onClose={() => setEditFieldCtx(null)}
        title={{ STRUCT: 'Alanı düzenle', BITFIELD: 'Bit alanını düzenle', ENUM: 'Enum değerini düzenle' }[editFieldCtx?.kind ?? 'ENUM']}
      >
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Ad</label>
            <input
              autoFocus
              value={editFieldForm.name}
              onChange={(e) => setEditFieldForm({ ...editFieldForm, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && handleEditField()}
              className={inputCls}
            />
          </div>
          {renderEditFieldForm()}
          {modalActions(() => setEditFieldCtx(null), handleEditField, 'Kaydet')}
        </div>
      </Modal>

      {/* Add Field Modal */}
      <Modal
        tone="light"
        open={!!addFieldCtx}
        onClose={() => setAddFieldCtx(null)}
        title={{ STRUCT: 'Alan ekle', BITFIELD: 'Bit alanı ekle', ENUM: 'Enum değeri ekle' }[addFieldCtx?.kind ?? 'ENUM']}
      >
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Ad</label>
            <input
              autoFocus
              placeholder="Örn. x"
              value={fieldForm.name}
              onChange={(e) => setFieldForm({ ...fieldForm, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && handleAddField()}
              className={inputCls}
            />
          </div>
          {addFieldCtx?.kind === 'STRUCT' && (
            <StructFieldForm
              form={fieldForm}
              onChange={setFieldForm}
              types={types}
              currentTypeId={addFieldCtx.typeId}
              defaultForType={defaultForType}
              isStructTypeName={isStructTypeName}
              isEnumTypeName={isEnumTypeName}
            />
          )}
          {addFieldCtx?.kind === 'BITFIELD' && (
            <BitfieldFieldForm
              form={fieldForm}
              onChange={setFieldForm}
              currentType={types.find((t) => t.id === addFieldCtx.typeId)}
            />
          )}
          {addFieldCtx?.kind === 'ENUM' && (
            <div>
              <label className={labelCls}>Tamsayı değer <span className="font-normal text-ink-mute">(opsiyonel)</span></label>
              <input
                type="number"
                value={fieldForm.int_value}
                onChange={(e) => setFieldForm({ ...fieldForm, int_value: e.target.value })}
                className={inputCls}
              />
            </div>
          )}
          {modalActions(() => setAddFieldCtx(null), handleAddField, 'Ekle')}
        </div>
      </Modal>
    </>
  )
}

// ---------------------------------------------------------------------------
// Shared form for struct field type/collection/default inputs
// ---------------------------------------------------------------------------

const PRIMITIVES_SET = new Set([
  'uint8','uint16','uint32','uint64','int8','int16','int32','int64',
  'float','double','bool','string',
])

interface FieldFormState {
  name: string
  type_name: string
  int_value: string
  default_value: string
  collection_kind: CollectionKind
  array_size: string
  bit_width: string
}

interface StructFieldFormProps {
  readonly form: FieldFormState
  readonly onChange: (f: FieldFormState) => void
  readonly types: import('../../api/types').CustomType[]
  readonly currentTypeId: number
  readonly defaultForType: (t: string) => string
  readonly isStructTypeName: (t: string) => boolean
  readonly isEnumTypeName: (t: string) => boolean
}

// ---------------------------------------------------------------------------
// Bit field form (BITFIELD tipleri için)
// ---------------------------------------------------------------------------

interface BitfieldFieldFormProps {
  readonly form: FieldFormState
  readonly onChange: (f: FieldFormState) => void
  readonly currentType: import('../../api/types').CustomType | undefined
}

function BitfieldFieldForm({ form, onChange, currentType }: BitfieldFieldFormProps) {
  const maxBits = BITFIELD_BIT_MAX[currentType?.base_type ?? 'uint8'] ?? 8
  const usedBits = (currentType?.fields ?? []).reduce((s, f) => s + (f.bit_width ?? 0), 0)

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label className="text-xs font-medium text-[#2a2e37]">Bit genişliği</label>
        <span className={`text-xs ${usedBits > maxBits ? 'text-rose-600' : 'text-ink-mute'}`}>
          {usedBits}/{maxBits}b kullanımda
        </span>
      </div>
      <input
        type="number"
        min="1"
        max={String(maxBits)}
        placeholder="Örn. 3"
        value={form.bit_width}
        onChange={(e) => onChange({ ...form, bit_width: e.target.value })}
        className={inputCls}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------

function StructFieldForm({ form, onChange, types, currentTypeId, defaultForType, isStructTypeName, isEnumTypeName }: StructFieldFormProps) {

  const handleTypeChange = (typeName: string) => {
    onChange({ ...form, type_name: typeName, default_value: defaultForType(typeName), collection_kind: null, array_size: '' })
  }

  const handleCollectionChange = (kind: CollectionKind) => {
    onChange({ ...form, collection_kind: kind, array_size: '' })
  }

  const isScalar = form.collection_kind === null
  const showDefault = isScalar && !isStructTypeName(form.type_name)
  const enumType = isEnumTypeName(form.type_name)
    ? types.find((t) => t.name === form.type_name && t.kind === 'ENUM') ?? null
    : null

  return (
    <>
      {/* Type selector */}
      <div>
      <label className={labelCls}>Tip</label>
      <select
        value={form.type_name}
        onChange={(e) => handleTypeChange(e.target.value)}
        className={inputCls}
      >
        <optgroup label="Primitifler">
          {Array.from(PRIMITIVES_SET).map((t) => <option key={t} value={t}>{t}</option>)}
        </optgroup>
        {types.some((t) => t.kind === 'ENUM') && (
          <optgroup label="Enum">
            {types.filter((t) => t.kind === 'ENUM').map((t) => (
              <option key={t.id} value={t.name}>{t.name}</option>
            ))}
          </optgroup>
        )}
        {types.some((t) => t.kind === 'STRUCT' && t.id !== currentTypeId) && (
          <optgroup label="Struct">
            {types.filter((t) => t.kind === 'STRUCT' && t.id !== currentTypeId).map((t) => (
              <option key={t.id} value={t.name}>{t.name}</option>
            ))}
          </optgroup>
        )}
      </select>
      </div>

      {/* Collection kind */}
      <div>
        <label className={labelCls}>Koleksiyon</label>
        <div className={segmentGroup}>
          {(['scalar', 'list', 'array'] as const).map((kind) => {
            const v = kind === 'scalar' ? null : kind
            return (
              <button key={kind} type="button" onClick={() => handleCollectionChange(v)} className={segment(form.collection_kind === v)}>
                {kind === 'scalar' ? 'Tekil' : kind === 'list' ? 'Liste' : 'Dizi'}
              </button>
            )
          })}
        </div>
      </div>

      {/* Array size */}
      {form.collection_kind === 'array' && (
        <div>
          <label className={labelCls}>Boyut</label>
          <input
            type="number"
            min="1"
            placeholder="Örn. 8"
            value={form.array_size}
            onChange={(e) => onChange({ ...form, array_size: e.target.value })}
            className={inputCls}
          />
        </div>
      )}

      {/* Default value — only for scalar non-struct fields */}
      {showDefault && (
        <div>
          <label className={labelCls}>Varsayılan değer</label>
          {enumType ? (
            <select
              value={form.default_value}
              onChange={(e) => onChange({ ...form, default_value: e.target.value })}
              className={inputCls}
            >
              {enumType.fields.map((f) => {
                const val = `${enumType.name}::${f.name}`
                return <option key={f.id} value={val}>{f.name}</option>
              })}
            </select>
          ) : (
            <input
              placeholder="Örn. 0"
              value={form.default_value}
              onChange={(e) => onChange({ ...form, default_value: e.target.value })}
              className={inputCls}
            />
          )}
        </div>
      )}
    </>
  )
}
