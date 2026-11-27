export interface ApiToken {
  id: number
  name: string
  /** Listede tanımak için ilk karakterler (yzt_xxxxxx) */
  prefix: string
  read_only: boolean
  created_at: string
  last_used_at: string | null
}

/** Düz `token` yalnızca oluşturma cevabında döner. */
export interface ApiTokenCreated extends ApiToken {
  token: string
}

export interface McpInfo {
  available: boolean
  version: string | null
}

export interface User {
  id: number
  username: string
  is_active: boolean
}

export type ProjectRole = 'VIEWER' | 'EDITOR' | 'OWNER'

export interface Project {
  id: number
  name: string
  description: string
  /** İsteği yapan kullanıcının bu projedeki rolü */
  my_role: ProjectRole
}

export interface UserSummary {
  id: number
  username: string
}

export interface ProjectMember {
  user_id: number
  username: string
  role: ProjectRole
}

export interface Component {
  id: number
  project_id: number
  name: string
}

export interface Interface {
  id: number
  project_id: number
  name: string
  component_a_id: number
  component_b_id: number
  /** En son kaydedilmiş versiyon numarası (hiç yoksa null). */
  latest_version: number | null
  /** Güncel hal son versiyondan farklı mı (hiç versiyon yoksa true). */
  has_draft_changes: boolean
  /** En son versiyonun kayıt zamanı (UTC ISO-8601). */
  latest_version_date: string | null
  /** Güncel halin sözleşme hash'i (sha256 hex) — üretilen koddaki kContract ile aynı */
  contract_hash: string
}

// ---------------------------------------------------------------------------
// Versiyonlama
// ---------------------------------------------------------------------------

export interface InterfaceVersion {
  id: number
  interface_id: number
  number: number
  contract_hash: string
  note: string
  created_at: string
  /** Kaydeden kullanıcının adı */
  created_by: string | null
}

export interface VersionCompare {
  /** null → boş sözleşme */
  from_number: number | null
  /** null → güncel (kaydedilmemiş) hal */
  to_number: number | null
  changes: ContractChange[]
}

export interface ContractChange {
  kind: 'added' | 'removed' | 'changed'
  target: 'interface' | 'component' | 'service' | 'message' | 'type'
  name: string
  detail: string
}

export interface ContractIssue {
  level: 'error' | 'warning'
  path: string
  message: string
}

export interface InterfaceDraft {
  has_changes: boolean
  latest_version: number | null
  suggested_number: number
  contract_hash: string
  changes: ContractChange[]
  issues: ContractIssue[]
  affected_interfaces: { id: number; name: string; types: string[] }[]
}

export interface DiscardPreview {
  /** Dönülecek versiyon (son kaydedilen) */
  version: number
  has_changes: boolean
  /** Geri alınacak değişiklikler (kaydet diyaloğundakiyle aynı yönde) */
  changes: ContractChange[]
  /** Tanımı versiyondaki haline dönecek ya da yeniden oluşturulacak ortak tipler */
  restored_types: string[]
  affected_interfaces: { id: number; name: string; reasons: string[] }[]
}

export interface ReleaseEntry {
  interface_id: number
  interface_version_id: number
  number: number
}

export interface ProjectRelease {
  id: number
  project_id: number
  name: string
  note: string
  created_at: string
  updated_at: string
  entries: ReleaseEntry[]
}

export interface Service {
  id: number
  interface_id: number
  name: string
}

export type MessageDirection = 'A_TO_B' | 'B_TO_A'

export interface Message {
  id: number
  service_id: number
  name: string
  direction: MessageDirection
  order: number
}

export interface Parameter {
  id: number
  message_id: number
  name: string
  type_name: string
  order: number
  collection_kind: 'list' | 'array' | null
  array_size: number | null
}

export type CustomTypeKind = 'STRUCT' | 'ENUM' | 'BITFIELD'

export interface TypeField {
  id: number
  custom_type_id: number
  name: string
  type_name: string | null
  int_value: number | null
  default_value?: string | null
  order: number
  collection_kind: 'list' | 'array' | null
  array_size: number | null
  bit_width: number | null
}

export interface GeneratedFile {
  name: string
  content: string
}

export interface CustomType {
  id: number
  project_id: number
  name: string
  kind: CustomTypeKind
  base_type?: string | null
  fields: TypeField[]
}

export type ScenarioKind = 'SYSTEM' | 'COMPONENT'

/** Test Tool senaryosu. `steps` JSON olarak saklanır; biçimini Test Tool sayfası belirler. */
export interface TestScenario {
  id: number
  project_id: number
  kind: ScenarioKind
  component_id: number | null
  name: string
  steps: unknown[]
}

/** Bir bileşen kartındaki senaryo girişi (kendi senaryosu ya da bağlı sistem senaryosu). */
export interface ScenarioEntry {
  id: number
  component_id: number
  scenario_id: number
  order: number
}
