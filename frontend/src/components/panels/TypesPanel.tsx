import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { typesApi } from '../../api/client'
import type { CustomType, CustomTypeKind } from '../../api/types'
import Modal from '../ui/Modal'

type CollectionKind = 'list' | 'array' | null

interface Props {
  projectId: number
  types: CustomType[]
  onChanged: () => void
}

const MIN_TYPES_H = 80
const MAX_TYPES_H = 440

const ENUM_BASE_TYPES = ['uint8', 'uint16', 'uint32', 'uint64', 'int8', 'int16', 'int32', 'int64']
const BITFIELD_BASE_TYPES = ['uint8', 'uint16', 'uint32', 'uint64']
const BITFIELD_BIT_MAX: Record<string, number> = { uint8: 8, uint16: 16, uint32: 32, uint64: 64 }

const PRIMITIVES = [
  'uint8','uint16','uint32','uint64',
  'int8','int16','int32','int64',
  'float','double','bool','string',
]

export default function TypesPanel({ projectId, types, onChanged }: Props) {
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
      <input
        placeholder="Tamsayı değer"
        type="number"
        value={editFieldForm.int_value}
        onChange={(e) => setEditFieldForm({ ...editFieldForm, int_value: e.target.value })}
        className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                   text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
      />
    )
  }

  const renderFieldContent = (ct: import('../../api/types').CustomType, f: import('../../api/types').TypeField) => {
    if (ct.kind === 'STRUCT') {
      return (
        <>
          <span className="text-primary">
            {(() => {
              if (f.collection_kind === 'list') return `list<${f.type_name}>`
              if (f.collection_kind === 'array') return `${f.type_name}[${f.array_size}]`
              return f.type_name
            })()}
          </span>{' '}
          <span className="text-slate-300">{f.name}</span>
          {f.collection_kind == null && !isStructTypeName(f.type_name ?? '') && (
            f.default_value
              ? <span className="text-slate-500"> = {f.default_value}</span>
              : <span className="text-slate-600"> = —</span>
          )}
        </>
      )
    }
    if (ct.kind === 'BITFIELD') {
      return (
        <>
          <span className="text-slate-300">{f.name}</span>
          <span className="text-slate-500"> : {f.bit_width ?? '?'}</span>
        </>
      )
    }
    return (
      <>
        <span className="text-slate-300">{f.name}</span>
        <span className="text-slate-500"> = {f.int_value}</span>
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

  return (
    <>
      <div className="flex-shrink-0">
        <div
          onMouseDown={startResize}
          className="h-1.5 bg-surface-border hover:bg-primary cursor-row-resize transition-colors"
        />
        {/* Header */}
        <div className="relative flex items-center justify-center px-4 py-2 border-b border-surface-border bg-surface-raised">
          <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Tipler</h4>
          <button
            onClick={() => { setAddTypeOpen(true); setTypeForm({ name: '', kind: 'STRUCT', base_type: 'uint8' }) }}
            className="absolute right-3 text-slate-500 hover:text-primary transition-colors"
          >
            <Plus size={14} />
          </button>
        </div>

        {/* Two-column content */}
        <div style={{ height: contentHeight }} className="flex bg-surface-raised overflow-hidden">
          {/* Left: Custom types */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1 min-w-0">
            {types.length === 0 && (
              <p className="text-xs text-slate-600 px-2 py-1">Henüz tip tanımlanmadı.</p>
            )}
            {types.map((ct) => (
              <div
                key={ct.id}
                className="rounded-lg bg-surface border border-surface-border"
              >
                {/* Type header */}
                <div className="flex items-center rounded-lg hover:bg-surface-border transition-colors group">
                  <button
                    onClick={() => toggle(ct.id)}
                    className="flex items-center gap-1.5 flex-1 min-w-0 px-3 py-1.5 text-left"
                  >
                    {expanded.has(ct.id)
                      ? <ChevronDown size={12} className="text-slate-400 flex-shrink-0" />
                      : <ChevronRight size={12} className="text-slate-400 flex-shrink-0" />}
                    <span className="text-xs font-mono text-slate-300 truncate">
                      <span className="text-indigo-400">
                        {({ STRUCT: 'struct', ENUM: 'enum', BITFIELD: 'bitfield' } as const)[ct.kind]}
                      </span>
                      {(ct.kind === 'ENUM' || ct.kind === 'BITFIELD') && (
                        <span className="text-slate-500"> : {ct.base_type ?? 'uint8'}</span>
                      )}
                      {ct.kind === 'BITFIELD' && (() => {
                        const used = ct.fields.reduce((s, f) => s + (f.bit_width ?? 0), 0)
                        const max = BITFIELD_BIT_MAX[ct.base_type ?? 'uint8'] ?? 8
                        return <span className={`ml-1 text-[10px] ${used > max ? 'text-red-400' : 'text-slate-600'}`}>[{used}/{max}b]</span>
                      })()}
                      {' '}{ct.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-0.5 pr-2 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                    <button
                      onClick={() => { setEditTypeCtx(ct); setEditTypeName(ct.name) }}
                      className="text-slate-500 hover:text-primary transition-colors p-0.5"
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      onClick={() => setDeleteConfirmType(ct)}
                      className="text-slate-500 hover:text-red-400 transition-colors p-0.5"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                {/* Fields */}
                {expanded.has(ct.id) && (
                  <div className="px-3 pb-2 space-y-0.5">
                    {ct.fields.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-start justify-between pl-4 pr-1 py-0.5 rounded
                                   hover:bg-surface-border group"
                      >
                        <div className="text-xs font-mono min-w-0 flex-1 leading-snug">
                          {renderFieldContent(ct, f)}
                        </div>
                        <div className="flex items-center gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-all">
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
                            className="text-slate-500 hover:text-primary transition-colors p-0.5"
                          >
                            <Pencil size={10} />
                          </button>
                          <button
                            onClick={() => handleDeleteField(ct.id, f.id)}
                            className="text-slate-500 hover:text-red-400 transition-colors p-0.5"
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        setAddFieldCtx({ typeId: ct.id, kind: ct.kind })
                        setFieldForm({ name: '', type_name: 'uint8', collection_kind: null, array_size: '', int_value: '', default_value: '0', bit_width: '' })
                      }}
                      className="flex items-center gap-1 pl-4 text-xs text-slate-600 hover:text-primary transition-colors"
                    >
                      <Plus size={10} /> {({ STRUCT: 'alan ekle', BITFIELD: 'bit alanı ekle', ENUM: 'değer ekle' } as const)[ct.kind]}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Right: Primitive types (readonly) */}
          <div className="w-28 flex-shrink-0 border-l border-surface-border overflow-y-auto py-2">
            <p className="text-xs text-slate-600 uppercase tracking-wide px-2 pb-1">Primitifler</p>
            {PRIMITIVES.map((p) => (
              <span
                key={p}
                className="block text-xs font-mono text-slate-500 px-3 py-0.5 truncate"
                title={p}
              >
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Add Type Modal */}
      <Modal open={addTypeOpen} onClose={() => setAddTypeOpen(false)} title="Tip Ekle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Tip adı"
            value={typeForm.name}
            onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && handleCreateType()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2">
            {(['STRUCT', 'ENUM', 'BITFIELD'] as CustomTypeKind[]).map((k) => (
              <button
                key={k}
                onClick={() => setTypeForm({ ...typeForm, kind: k })}
                className={`flex-1 py-1.5 rounded-lg text-xs border transition-colors
                  ${typeForm.kind === k
                    ? 'bg-primary border-primary text-white'
                    : 'border-surface-border text-slate-400 hover:border-slate-500'}`}
              >
                {k}
              </button>
            ))}
          </div>
          {(typeForm.kind === 'ENUM' || typeForm.kind === 'BITFIELD') && (
            <div>
              <p className="text-xs text-slate-400 mb-1">Temel Tip</p>
              <select
                value={typeForm.base_type}
                onChange={(e) => setTypeForm({ ...typeForm, base_type: e.target.value })}
                className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                           text-white focus:outline-none focus:border-primary text-sm"
              >
                {(typeForm.kind === 'BITFIELD' ? BITFIELD_BASE_TYPES : ENUM_BASE_TYPES).map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddTypeOpen(false)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleCreateType} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Oluştur</button>
          </div>
        </div>
      </Modal>

      {/* Edit Type Modal */}
      <Modal open={!!editTypeCtx} onClose={() => setEditTypeCtx(null)} title="Tipi Düzenle">
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Tip adı"
            value={editTypeName}
            onChange={(e) => setEditTypeName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleEditType()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditTypeCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleEditType} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Kaydet</button>
          </div>
        </div>
      </Modal>

      {/* Delete Type Confirm Modal */}
      <Modal open={!!deleteConfirmType} onClose={() => setDeleteConfirmType(null)} title="Tipi Sil">
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            <span className="text-white font-mono">{deleteConfirmType?.name}</span> tipini silmek istediğinizden emin misiniz?
            Bu işlem geri alınamaz.
          </p>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setDeleteConfirmType(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleDeleteType} className="px-3 py-1.5 text-sm bg-red-600 hover:bg-red-500 text-white rounded-lg">Sil</button>
          </div>
        </div>
      </Modal>

      {/* Edit Field Modal */}
      <Modal
        open={!!editFieldCtx}
        onClose={() => setEditFieldCtx(null)}
        title={{ STRUCT: 'Alanı Düzenle', BITFIELD: 'Bit Alanını Düzenle', ENUM: 'Enum Değerini Düzenle' }[editFieldCtx?.kind ?? 'ENUM']}
      >
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Ad"
            value={editFieldForm.name}
            onChange={(e) => setEditFieldForm({ ...editFieldForm, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && handleEditField()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
          {renderEditFieldForm()}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditFieldCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleEditField} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Kaydet</button>
          </div>
        </div>
      </Modal>

      {/* Add Field Modal */}
      <Modal
        open={!!addFieldCtx}
        onClose={() => setAddFieldCtx(null)}
        title={{ STRUCT: 'Alan Ekle', BITFIELD: 'Bit Alanı Ekle', ENUM: 'Enum Değeri Ekle' }[addFieldCtx?.kind ?? 'ENUM']}
      >
        <div className="space-y-3">
          <input
            autoFocus
            placeholder="Ad"
            value={fieldForm.name}
            onChange={(e) => setFieldForm({ ...fieldForm, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && handleAddField()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
          />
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
            <input
              placeholder="Tamsayı değer (opsiyonel)"
              type="number"
              value={fieldForm.int_value}
              onChange={(e) => setFieldForm({ ...fieldForm, int_value: e.target.value })}
              className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                         text-white placeholder-slate-500 focus:outline-none focus:border-primary text-sm"
            />
          )}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAddFieldCtx(null)} className="px-3 py-1.5 text-sm text-slate-400 hover:text-white">İptal</button>
            <button onClick={handleAddField} className="px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg">Ekle</button>
          </div>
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
  const inputCls = 'w-full bg-surface border border-surface-border rounded-lg px-3 py-2 text-white focus:outline-none focus:border-primary text-sm'
  const maxBits = BITFIELD_BIT_MAX[currentType?.base_type ?? 'uint8'] ?? 8
  const usedBits = (currentType?.fields ?? []).reduce((s, f) => s + (f.bit_width ?? 0), 0)

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <p className="text-xs text-slate-400">Bit genişliği</p>
        <span className={`text-xs ${usedBits > maxBits ? 'text-red-400' : 'text-slate-600'}`}>
          {usedBits}/{maxBits}b kullanımda
        </span>
      </div>
      <input
        type="number"
        min="1"
        max={String(maxBits)}
        placeholder="Örn: 3"
        value={form.bit_width}
        onChange={(e) => onChange({ ...form, bit_width: e.target.value })}
        className={inputCls}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------

function StructFieldForm({ form, onChange, types, currentTypeId, defaultForType, isStructTypeName, isEnumTypeName }: StructFieldFormProps) {
  const inputCls = 'w-full bg-surface border border-surface-border rounded-lg px-3 py-2 text-white focus:outline-none focus:border-primary text-sm'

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

      {/* Collection kind */}
      <div>
        <p className="text-xs text-slate-400 mb-1.5">Koleksiyon</p>
        <div className="flex gap-4">
          {(['scalar', 'list', 'array'] as const).map((kind) => (
            <label key={kind} className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="field_coll"
                checked={form.collection_kind === (kind === 'scalar' ? null : kind)}
                onChange={() => handleCollectionChange(kind === 'scalar' ? null : kind)}
                className="accent-primary"
              />
              <span className="text-xs text-slate-300">{kind}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Array size */}
      {form.collection_kind === 'array' && (
        <div>
          <p className="text-xs text-slate-400 mb-1">Boyut</p>
          <input
            type="number"
            min="1"
            placeholder="Örn: 8"
            value={form.array_size}
            onChange={(e) => onChange({ ...form, array_size: e.target.value })}
            className={inputCls}
          />
        </div>
      )}

      {/* Default value — only for scalar non-struct fields */}
      {showDefault && (
        <div>
          <p className="text-xs text-slate-400 mb-1">Varsayılan değer</p>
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
              placeholder="Örn: 0"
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
