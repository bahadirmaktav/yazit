/**
 * Test Tool'un sakladığı senaryo adımı biçimini (frontend `stepToJson`) düz değerlerden üretir.
 * Biçim değişirse `frontend/src/pages/TestToolRunnerPage.tsx` ile birlikte güncelle.
 */
import type { CollectionKind, CustomType, Parameter } from './api.js'

const PRIMITIVES = new Set([
  'uint8', 'uint16', 'uint32', 'uint64', 'int8', 'int16', 'int32', 'int64', 'float', 'double', 'bool', 'string',
])

export type ValueNode =
  | { kind: 'primitive'; value: string; typeName: string }
  | { kind: 'struct'; typeName: string; fields: { name: string; typeName: string; node: ValueNode }[] }
  | { kind: 'array' | 'list'; typeName: string; items: ValueNode[] }

export interface StoredParam {
  id: number; name: string; typeName: string; collectionKind: CollectionKind; node: ValueNode
}
export interface StoredStep {
  title: string; messageId: number; direction?: 'IN' | 'OUT'; params: StoredParam[]
}

export class StepBuilder {
  readonly warnings: string[] = []
  private byName: Map<string, CustomType>

  constructor(types: CustomType[]) {
    this.byName = new Map(types.map((t) => [t.name, t]))
  }

  private baseNode(typeName: string): ValueNode {
    const ct = this.byName.get(typeName)
    if (PRIMITIVES.has(typeName) || !ct || ct.kind !== 'STRUCT') return { kind: 'primitive', value: '', typeName }
    return {
      kind: 'struct',
      typeName,
      fields: [...ct.fields].sort((a, b) => a.order - b.order || a.id - b.id).map((f) => {
        const t = f.type_name ?? 'uint8'
        return { name: f.name, typeName: t, node: this.collectionNode(t, f.collection_kind, f.array_size) }
      }),
    }
  }

  private collectionNode(typeName: string, kind: CollectionKind, size: number | null): ValueNode {
    if (kind === 'array') return { kind: 'array', typeName, items: Array.from({ length: size ?? 0 }, () => this.baseNode(typeName)) }
    if (kind === 'list') return { kind: 'list', typeName, items: [] }
    return this.baseNode(typeName)
  }

  private primitiveValue(typeName: string, value: unknown, path: string): string {
    if (value === undefined || value === null) return ''
    const ct = this.byName.get(typeName)
    // Ajan enum adlarını her yerde çözemez → burada sayıya çevir
    if (ct && ct.kind === 'ENUM' && typeof value === 'string' && !/^-?\d+$/.test(value.trim())) {
      const name = value.includes('::') ? value.split('::').pop()! : value
      const field = ct.fields.find((f) => f.name === name)
      if (field && typeof field.int_value === 'number') return String(field.int_value)
      this.warnings.push(`${path}: '${value}' ${typeName} enum'unda yok (geçerli: ${ct.fields.map((f) => f.name).join(', ')})`)
      return ''
    }
    if (typeof value === 'object') {
      this.warnings.push(`${path}: ${typeName} için düz değer bekleniyordu`)
      return ''
    }
    return String(value)
  }

  private fill(node: ValueNode, value: unknown, path: string): ValueNode {
    if (node.kind === 'primitive') return { ...node, value: this.primitiveValue(node.typeName, value, path) }
    if (node.kind === 'struct') {
      const obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
      if (value !== undefined && obj !== value) this.warnings.push(`${path}: ${node.typeName} için nesne bekleniyordu`)
      for (const key of Object.keys(obj)) {
        if (!node.fields.some((f) => f.name === key)) this.warnings.push(`${path}.${key}: ${node.typeName} içinde böyle bir alan yok`)
      }
      return { ...node, fields: node.fields.map((f) => ({ ...f, node: this.fill(f.node, obj[f.name], `${path}.${f.name}`) })) }
    }
    const arr = Array.isArray(value) ? value : []
    if (value !== undefined && !Array.isArray(value)) this.warnings.push(`${path}: dizi bekleniyordu`)
    if (node.kind === 'array') {
      if (arr.length > node.items.length) this.warnings.push(`${path}: dizi ${node.items.length} elemanlı, fazlası atıldı`)
      return { ...node, items: node.items.map((it, i) => this.fill(it, arr[i], `${path}[${i}]`)) }
    }
    return { ...node, items: arr.map((v, i) => this.fill(this.baseNode(node.typeName), v, `${path}[${i}]`)) }
  }

  params(params: Parameter[], values: Record<string, unknown> | undefined, path: string): StoredParam[] {
    const vals = values ?? {}
    for (const key of Object.keys(vals)) {
      if (!params.some((p) => p.name === key)) this.warnings.push(`${path}.${key}: mesajda böyle bir parametre yok`)
    }
    return [...params].sort((a, b) => a.order - b.order || a.id - b.id).map((p) => ({
      id: p.id,
      name: p.name,
      typeName: p.type_name,
      collectionKind: p.collection_kind,
      node: this.fill(this.collectionNode(p.type_name, p.collection_kind, p.array_size), vals[p.name], `${path}.${p.name}`),
    }))
  }
}
