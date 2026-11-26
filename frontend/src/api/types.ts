export interface User {
  id: number
  username: string
  is_active: boolean
}

export interface Project {
  id: number
  name: string
  description: string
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
