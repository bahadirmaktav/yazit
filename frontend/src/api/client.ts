import axios from 'axios'
import type {
  ApiToken, ApiTokenCreated, McpInfo, Component, CustomType, GeneratedFile, Interface, DiscardPreview, InterfaceDraft, InterfaceVersion, Message, VersionCompare,
  Parameter, Project, ProjectMember, ProjectRelease, ProjectRole, ScenarioEntry, ScenarioKind, Service, TestScenario, TypeField, User, UserSummary,
} from './types'

const api = axios.create({ baseURL: '/api' })

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
    }
    return Promise.reject(err)
  },
)

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const authApi = {
  login: (username: string, password: string) =>
    api.post<{ access_token: string }>('/auth/login', { username, password }),
  register: (username: string, password: string) =>
    api.post<{ access_token: string }>('/auth/register', { username, password }),
  config: () => api.get<{ registration_enabled: boolean }>('/auth/config'),
  me:() => api.get<User>('/auth/me'),
}

/** Kişisel erişim token'ları (MCP sunucusu için) — yalnızca oturum JWT'siyle yönetilir. */
export const tokensApi = {
  list: () => api.get<ApiToken[]>('/auth/tokens/'),
  create: (name: string, read_only: boolean) => api.post<ApiTokenCreated>('/auth/tokens/', { name, read_only }),
  revoke: (id: number) => api.delete(`/auth/tokens/${id}`),
}

export const mcpApi = {
  info: () => api.get<McpInfo>('/mcp/info'),
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
export const projectsApi = {
  list: () => api.get<Project[]>('/projects/'),
  create: (name: string, description = '', members: { user_id: number; role: ProjectRole }[] = []) =>
    api.post<Project>('/projects/', { name, description, members }),
  update: (id: number, data: { name?: string; description?: string }) =>
    api.patch<Project>(`/projects/${id}`, data),
  delete: (id: number) => api.delete(`/projects/${id}`),
}

export const membersApi = {
  list: (pid: number) => api.get<ProjectMember[]>(`/projects/${pid}/members/`),
  add: (pid: number, user_id: number, role: ProjectRole) =>
    api.post<ProjectMember>(`/projects/${pid}/members/`, { user_id, role }),
  update: (pid: number, user_id: number, role: ProjectRole) =>
    api.patch<ProjectMember>(`/projects/${pid}/members/${user_id}`, { role }),
  remove: (pid: number, user_id: number) => api.delete(`/projects/${pid}/members/${user_id}`),
}

export const usersApi = {
  search: (q: string) => api.get<UserSummary[]>('/users/', { params: { q } }),
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------
export const componentsApi = {
  list: (projectId: number) =>
    api.get<Component[]>(`/projects/${projectId}/components/`),
  create: (projectId: number, name: string) =>
    api.post<Component>(`/projects/${projectId}/components/`, { name }),
  update: (projectId: number, id: number, name: string) =>
    api.patch<Component>(`/projects/${projectId}/components/${id}`, { name }),
  delete: (projectId: number, id: number) =>
    api.delete(`/projects/${projectId}/components/${id}`),
}

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------
export const interfacesApi = {
  list: (projectId: number) =>
    api.get<Interface[]>(`/projects/${projectId}/interfaces/`),
  create: (projectId: number, data: { name: string; component_a_id: number; component_b_id: number }) =>
    api.post<Interface>(`/projects/${projectId}/interfaces/`, data),
  update: (projectId: number, id: number, name: string) =>
    api.patch<Interface>(`/projects/${projectId}/interfaces/${id}`, { name }),
  delete: (projectId: number, id: number) =>
    api.delete(`/projects/${projectId}/interfaces/${id}`),
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------
export const servicesApi = {
  list: (projectId: number, interfaceId: number) =>
    api.get<Service[]>(`/projects/${projectId}/interfaces/${interfaceId}/services/`),
  create: (projectId: number, interfaceId: number, data: { name: string }) =>
    api.post<Service>(`/projects/${projectId}/interfaces/${interfaceId}/services/`, data),
  update: (projectId: number, interfaceId: number, id: number, data: { name: string }) =>
    api.patch<Service>(`/projects/${projectId}/interfaces/${interfaceId}/services/${id}`, data),
  delete: (projectId: number, interfaceId: number, id: number) =>
    api.delete(`/projects/${projectId}/interfaces/${interfaceId}/services/${id}`),
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------
const msgBase = (pid: number, iid: number, sid: number) =>
  `/projects/${pid}/interfaces/${iid}/services/${sid}/messages`

export const messagesApi = {
  list: (pid: number, iid: number, sid: number) =>
    api.get<Message[]>(`${msgBase(pid, iid, sid)}/`),
  create: (pid: number, iid: number, sid: number, data: { name: string; direction: string }) =>
    api.post<Message>(`${msgBase(pid, iid, sid)}/`, data),
  update: (pid: number, iid: number, sid: number, mid: number, data: Partial<{ name: string; direction: string }>) =>
    api.patch<Message>(`${msgBase(pid, iid, sid)}/${mid}`, data),
  reorder: (pid: number, iid: number, sid: number, ids: number[]) =>
    api.put<Message[]>(`${msgBase(pid, iid, sid)}/order`, { ids }),
  delete: (pid: number, iid: number, sid: number, mid: number) =>
    api.delete(`${msgBase(pid, iid, sid)}/${mid}`),
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------
const paramBase = (pid: number, iid: number, sid: number, mid: number) =>
  `${msgBase(pid, iid, sid)}/${mid}/parameters`

export const parametersApi = {
  list: (pid: number, iid: number, sid: number, mid: number) =>
    api.get<Parameter[]>(`${paramBase(pid, iid, sid, mid)}/`),
  create: (pid: number, iid: number, sid: number, mid: number, data: { name: string; type_name: string; order?: number; collection_kind?: 'list' | 'array' | null; array_size?: number | null }) =>
    api.post<Parameter>(`${paramBase(pid, iid, sid, mid)}/`, data),
  update: (pid: number, iid: number, sid: number, mid: number, paramId: number, data: Partial<{ name: string; type_name: string; order: number; collection_kind: string | null; array_size: number | null }>) =>
    api.patch<Parameter>(`${paramBase(pid, iid, sid, mid)}/${paramId}`, data),
  delete: (pid: number, iid: number, sid: number, mid: number, paramId: number) =>
    api.delete(`${paramBase(pid, iid, sid, mid)}/${paramId}`),
}

// ---------------------------------------------------------------------------
// Custom Types
// ---------------------------------------------------------------------------
export const typesApi = {
  list: (projectId: number) =>
    api.get<CustomType[]>(`/projects/${projectId}/types/`),
  create: (projectId: number, data: { name: string; kind: string; base_type?: string }) =>
    api.post<CustomType>(`/projects/${projectId}/types/`, data),
  update: (projectId: number, id: number, name: string) =>
    api.patch<CustomType>(`/projects/${projectId}/types/${id}`, { name }),
  delete: (projectId: number, id: number) =>
    api.delete(`/projects/${projectId}/types/${id}`),
  createField: (projectId: number, typeId: number, data: { name: string; type_name?: string; int_value?: number; default_value?: string | null; order?: number; collection_kind?: string | null; array_size?: number | null; bit_width?: number | null }) =>
    api.post<TypeField>(`/projects/${projectId}/types/${typeId}/fields`, data),
  updateField: (projectId: number, typeId: number, fieldId: number, data: Partial<{ name: string; type_name: string; int_value: number; default_value: string | null; order: number; collection_kind: string | null; array_size: number | null; bit_width: number | null }>) =>
    api.patch<TypeField>(`/projects/${projectId}/types/${typeId}/fields/${fieldId}`, data),
  deleteField: (projectId: number, typeId: number, fieldId: number) =>
    api.delete(`/projects/${projectId}/types/${typeId}/fields/${fieldId}`),
}

// ---------------------------------------------------------------------------
// Code Generation
// ---------------------------------------------------------------------------
export const scenariosApi = {
  list: (projectId: number) =>
    api.get<TestScenario[]>(`/projects/${projectId}/scenarios/`),
  create: (projectId: number, data: { kind: ScenarioKind; name: string; component_id?: number; steps?: unknown[] }) =>
    api.post<TestScenario>(`/projects/${projectId}/scenarios/`, data),
  update: (projectId: number, id: number, data: Partial<{ name: string; steps: unknown[] }>) =>
    api.patch<TestScenario>(`/projects/${projectId}/scenarios/${id}`, data),
  delete: (projectId: number, id: number) =>
    api.delete(`/projects/${projectId}/scenarios/${id}`),
}

export const scenarioEntriesApi = {
  list: (projectId: number, componentId: number) =>
    api.get<ScenarioEntry[]>(`/projects/${projectId}/components/${componentId}/scenario-entries/`),
  link: (projectId: number, componentId: number, scenarioId: number) =>
    api.post<ScenarioEntry>(`/projects/${projectId}/components/${componentId}/scenario-entries/`, { scenario_id: scenarioId }),
  remove: (projectId: number, componentId: number, entryId: number) =>
    api.delete(`/projects/${projectId}/components/${componentId}/scenario-entries/${entryId}`),
}

export const codegenApi = {
  generate: async (projectId: number, componentId: number, componentName: string) => {
    const response = await api.get(
      `/projects/${projectId}/components/${componentId}/generate`,
      { responseType: 'blob' },
    )
    const url = URL.createObjectURL(response.data)
    const a = document.createElement('a')
    a.href = url
    a.download = `${componentName}_generated.zip`
    a.click()
    URL.revokeObjectURL(url)
  },
  preview: (projectId: number, componentId: number) =>
    api.get<{ files: GeneratedFile[] }>(`/projects/${projectId}/components/${componentId}/preview`),
}

// ---------------------------------------------------------------------------
// Versiyonlama
// ---------------------------------------------------------------------------
export const versionsApi = {
  list: (projectId: number, interfaceId: number) =>
    api.get<InterfaceVersion[]>(`/projects/${projectId}/interfaces/${interfaceId}/versions/`),
  draft: (projectId: number, interfaceId: number) =>
    api.get<InterfaceDraft>(`/projects/${projectId}/interfaces/${interfaceId}/versions/draft`),
  create: (projectId: number, interfaceId: number, data: { number?: number; note?: string }) =>
    api.post<InterfaceVersion>(`/projects/${projectId}/interfaces/${interfaceId}/versions/`, data),
  discardPreview: (projectId: number, interfaceId: number) =>
    api.get<DiscardPreview>(`/projects/${projectId}/interfaces/${interfaceId}/versions/discard`),
  /** Kaydedilmemiş değişiklikleri atıp güncel hali son versiyona döndürür */
  discard: (projectId: number, interfaceId: number) =>
    api.post<DiscardPreview>(`/projects/${projectId}/interfaces/${interfaceId}/versions/discard`),
  /** fromId yoksa boş sözleşmeden, toId yoksa güncel halden */
  compare: (projectId: number, interfaceId: number, fromId: number | null, toId: number | null) =>
    api.get<VersionCompare>(`/projects/${projectId}/interfaces/${interfaceId}/versions/compare`, {
      params: { ...(fromId !== null ? { from_id: fromId } : {}), ...(toId !== null ? { to_id: toId } : {}) },
    }),
}

export const releasesApi = {
  list: (projectId: number) =>
    api.get<ProjectRelease[]>(`/projects/${projectId}/releases/`),
  create: (projectId: number, data: { name: string; note?: string }) =>
    api.post<ProjectRelease>(`/projects/${projectId}/releases/`, data),
  update: (projectId: number, id: number, data: { name?: string; note?: string }) =>
    api.patch<ProjectRelease>(`/projects/${projectId}/releases/${id}`, data),
  delete: (projectId: number, id: number) =>
    api.delete(`/projects/${projectId}/releases/${id}`),
  setEntries: (projectId: number, id: number, entries: { interface_id: number; interface_version_id: number | null }[]) =>
    api.put<ProjectRelease>(`/projects/${projectId}/releases/${id}/entries`, { entries }),
}

/** FastAPI hata gövdesinden kullanıcıya gösterilecek metni çıkarır. */
export function apiErrorMessage(err: unknown, fallback = 'İşlem başarısız'): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object' && 'message' in detail) return String((detail as { message: unknown }).message)
  return fallback
}
