/** Yazit REST API istemcisi (kişisel erişim token'ıyla). */

export class ApiError extends Error {
  constructor(public status: number, public detail: unknown, method: string, path: string) {
    super(`${method} ${path} → ${status}: ${formatDetail(detail)}`)
  }
}

/** FastAPI `detail` alanı: düz metin ya da doğrulama hatası listesi. */
export function formatDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        const rec = d as { loc?: unknown[]; msg?: string }
        const loc = Array.isArray(rec.loc) ? rec.loc.filter((x) => x !== 'body').join('.') : ''
        return loc ? `${loc}: ${rec.msg}` : String(rec.msg ?? JSON.stringify(d))
      })
      .join('; ')
  }
  return JSON.stringify(detail)
}

export class YazitApi {
  private base: string

  constructor(baseUrl: string, private token: string) {
    this.base = baseUrl.replace(/\/+$/, '')
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (res.status === 204) return undefined as T
    const text = await res.text()
    let data: unknown = text
    try {
      data = text ? JSON.parse(text) : undefined
    } catch {
      // düz metin cevap
    }
    if (!res.ok) {
      const detail = data && typeof data === 'object' && 'detail' in data ? (data as { detail: unknown }).detail : data
      throw new ApiError(res.status, detail, method, path)
    }
    return data as T
  }

  get<T>(path: string) { return this.request<T>('GET', path) }
  post<T>(path: string, body: unknown) { return this.request<T>('POST', path, body) }
  patch<T>(path: string, body: unknown) { return this.request<T>('PATCH', path, body) }
}

// ---------------------------------------------------------------------------
// Backend şemaları (yalnızca kullanılan alanlar)
// ---------------------------------------------------------------------------

export type Role = 'VIEWER' | 'EDITOR' | 'OWNER'
export type Direction = 'A_TO_B' | 'B_TO_A'
export type CollectionKind = 'list' | 'array' | null

export interface Project { id: number; name: string; description: string; my_role: Role }
export interface Component { id: number; project_id: number; name: string }
export interface Interface {
  id: number; project_id: number; name: string
  component_a_id: number; component_b_id: number
  latest_version: number | null; has_draft_changes: boolean; contract_hash: string
}
export interface Service { id: number; interface_id: number; name: string }
export interface Message { id: number; service_id: number; name: string; direction: Direction; order: number }
export interface Parameter {
  id: number; message_id: number; name: string; type_name: string; order: number
  collection_kind: CollectionKind; array_size: number | null
}
export interface TypeField {
  id: number; name: string; type_name: string | null; int_value: number | null
  default_value: string | null; order: number
  collection_kind: CollectionKind; array_size: number | null; bit_width: number | null
}
export interface CustomType {
  id: number; name: string; kind: 'STRUCT' | 'ENUM' | 'BITFIELD'; base_type: string | null; fields: TypeField[]
}
export interface Scenario {
  id: number; kind: 'SYSTEM' | 'COMPONENT'; component_id: number | null; name: string; steps: unknown[]
}
export interface ContractParam { name: string; type: string; collection: CollectionKind; array_size: number | null }
export interface ContractMessage { id: number; name: string; direction: Direction; params: ContractParam[] }
export interface Contract {
  interface: { id: number; name: string }
  component_a: { id: number; name: string }
  component_b: { id: number; name: string }
  services: { name: string; messages: ContractMessage[] }[]
  types: unknown[]
}
export interface DraftInfo {
  has_changes: boolean; latest_version: number | null; suggested_number: number
  changes: { kind: string; target: string; name: string; detail: string }[]
  issues: { level: 'error' | 'warning'; path: string; message: string }[]
  affected_interfaces: { id: number; name: string; types: string[] }[]
}
