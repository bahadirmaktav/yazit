#!/usr/bin/env node
/**
 * Yazit MCP sunucusu (stdio). İstemci (Claude Code, OpenCode, Cursor …) oturum açılınca başlatır.
 * Ortam: YAZIT_URL (ör. https://yazit.local/api), YAZIT_TOKEN (yzt_...; Yazit → Asistan bağlantısı).
 * stdout MCP protokolüne ayrılmıştır — günlükler yalnızca stderr'e.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

import {
  ApiError, YazitApi,
  type Component, type Contract, type CustomType, type Direction, type DraftInfo, type Interface,
  type Message, type Parameter, type Project, type Scenario, type Service, type TypeField,
} from './api.js'
import { StepBuilder, type StoredStep } from './scenario.js'

declare const __VERSION__: string
const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev'

const INSTRUCTIONS = `Yazit: bileşenler arası haberleşme arayüzlerini tanımlayıp bunlardan kod üreten araç.

Model: Proje → Bileşen (Component) ve Arayüz (Interface, iki bileşen arasında) → Servis → Mesaj → Parametre.
Kullanıcı tanımlı tipler (STRUCT / ENUM / BITFIELD) proje geneldir. Primitifler: uint8..uint64, int8..int64,
float, double, bool, string. Parametre/alan skalar, "list" (değişken uzunluk) ya da "array" (sabit, array_size) olabilir.

- Mesaj ID'si wire'daki mesaj tipidir; üretilen kodda k{Mesaj}Id olarak geçer. Kod yazarken ID'yi
  get_interface'ten al, uydurma.
- Bu araçlarla yapılan her değişiklik TASLAKTIR. Versiyonu kaydetmek ve taslağı geri almak kullanıcının
  Yazit arayüzünden yaptığı işlemlerdir; değişiklikten sonra kullanıcıya bunu hatırlat.
- Silme araçları yoktur; yanlış eklenen öğeyi kullanıcıya söyle (Yazit'ten silebilir ya da taslağı geri alabilir).
- Tasarım araçları projede en az EDITOR rolü ister; okuma ve senaryo araçları VIEWER ile çalışır.
- Bir değişiklikten sonra dönen "issues" listesindeki error'lar versiyon kaydını engeller; düzelt.
- Kod önizlemesi her zaman güncel (taslak dahil) halden üretilir.`

const api = (() => {
  const url = process.env.YAZIT_URL
  const token = process.env.YAZIT_TOKEN
  if (!url || !token) return null
  return new YazitApi(url, token)
})()

function client(): YazitApi {
  if (!api) {
    throw new Error('YAZIT_URL ve YAZIT_TOKEN ortam değişkenleri tanımlı değil. Yazit → "Asistana bağla" sayfasındaki kurulum adımlarını izle.')
  }
  return api
}

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const ok = (data: unknown): ToolResult => ({
  content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
})

function wrap<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return ok(await fn(args))
    } catch (e) {
      const msg = e instanceof ApiError
        ? (e.status === 403 ? `Yetki yok (403): ${e.message}` : e.status === 401 ? `Token geçersiz ya da iptal edilmiş (401): ${e.message}` : e.message)
        : e instanceof Error ? e.message : String(e)
      return { content: [{ type: 'text', text: msg }], isError: true }
    }
  }
}

const P = (pid: number) => `/projects/${pid}`
const I = (pid: number, iid: number) => `${P(pid)}/interfaces/${iid}`
const S = (pid: number, iid: number, sid: number) => `${I(pid, iid)}/services/${sid}`
const M = (pid: number, iid: number, sid: number, mid: number) => `${S(pid, iid, sid)}/messages/${mid}`

const typeSig = (t: string, kind: string | null, size: number | null) =>
  kind === 'list' ? `list<${t}>` : kind === 'array' ? `array<${t}, ${size}>` : t

/** Taslak durumunun kısa özeti — her tasarım değişikliğinden sonra döner. */
async function draftSummary(pid: number, iid: number) {
  const d = await client().get<DraftInfo>(`${I(pid, iid)}/versions/draft`)
  return {
    has_changes: d.has_changes,
    latest_version: d.latest_version,
    issues: d.issues,
    ...(d.affected_interfaces.length ? { affected_interfaces: d.affected_interfaces } : {}),
  }
}

async function findInterface(pid: number, iid: number): Promise<Interface> {
  return client().get<Interface>(I(pid, iid))
}

/** Mesajın arayüzü, servisi ve parametreleri — proje çapında ID ile. */
interface MessageRef { iface: Interface; service: Service; message: Message; params: Parameter[] }

async function indexMessages(pid: number): Promise<Map<number, MessageRef>> {
  const c = client()
  const out = new Map<number, MessageRef>()
  const ifaces = await c.get<Interface[]>(`${P(pid)}/interfaces/`)
  await Promise.all(ifaces.map(async (iface) => {
    const services = await c.get<Service[]>(`${I(pid, iface.id)}/services/`)
    await Promise.all(services.map(async (service) => {
      const messages = await c.get<Message[]>(`${S(pid, iface.id, service.id)}/messages/`)
      await Promise.all(messages.map(async (message) => {
        const params = await c.get<Parameter[]>(`${M(pid, iface.id, service.id, message.id)}/parameters/`)
        out.set(message.id, { iface, service, message, params })
      }))
    }))
  }))
  return out
}

const senderOf = (iface: Interface, dir: Direction) => (dir === 'A_TO_B' ? iface.component_a_id : iface.component_b_id)

function directionFor(iface: Interface, senderComponentId: number): Direction {
  if (senderComponentId === iface.component_a_id) return 'A_TO_B'
  if (senderComponentId === iface.component_b_id) return 'B_TO_A'
  throw new Error(`Bileşen ${senderComponentId} bu arayüzde yok (arayüz ${iface.component_a_id} ↔ ${iface.component_b_id})`)
}

// ---------------------------------------------------------------------------
// Şemalar
// ---------------------------------------------------------------------------

const projectId = z.number().int().describe('Proje ID (list_projects)')
const collection = {
  collection_kind: z.enum(['list', 'array']).optional().describe('Boş: skalar. list → std::vector, array → std::array'),
  array_size: z.number().int().positive().optional().describe('collection_kind=array ise zorunlu'),
}
const paramInput = z.object({
  name: z.string().describe('Geçerli bir tanımlayıcı (C++ anahtar kelimesi olmayan)'),
  type_name: z.string().describe('Primitif ya da projedeki custom type adı'),
  ...collection,
})
const fieldInput = z.object({
  name: z.string(),
  type_name: z.string().optional().describe('STRUCT alanı için tip'),
  default_value: z.string().optional().describe('STRUCT alanı için opsiyonel C++ literal'),
  int_value: z.number().int().optional().describe('ENUM değeri'),
  bit_width: z.number().int().min(1).max(64).optional().describe('BITFIELD alan genişliği'),
  ...collection,
})

// ---------------------------------------------------------------------------
// Sunucu
// ---------------------------------------------------------------------------

const server = new McpServer({ name: 'yazit', version: VERSION }, { instructions: INSTRUCTIONS })

// --- Okuma ------------------------------------------------------------------

server.registerTool('list_projects', {
  title: 'Projeleri listele',
  description: 'Kullanıcının üyesi olduğu Yazit projeleri ve rolü (VIEWER / EDITOR / OWNER).',
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, wrap(async () => client().get<Project[]>('/projects/')))

server.registerTool('get_project_overview', {
  title: 'Proje özeti',
  description: 'Bileşenler, arayüzler (versiyon/taslak durumu), servisler, mesajlar (ID, gönderen → alıcı, parametre imzası) ve custom type adları.',
  inputSchema: { project_id: projectId },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id }: { project_id: number }) => {
  const c = client()
  const [project, components, ifaces, types] = await Promise.all([
    c.get<Project>(P(project_id)),
    c.get<Component[]>(`${P(project_id)}/components/`),
    c.get<Interface[]>(`${P(project_id)}/interfaces/`),
    c.get<CustomType[]>(`${P(project_id)}/types/`),
  ])
  const name = (id: number) => components.find((x) => x.id === id)?.name ?? `#${id}`
  const interfaces = await Promise.all(ifaces.map(async (iface) => {
    const contract = await c.get<Contract>(`${I(project_id, iface.id)}/versions/live`)
    return {
      id: iface.id,
      name: iface.name,
      component_a: { id: iface.component_a_id, name: name(iface.component_a_id) },
      component_b: { id: iface.component_b_id, name: name(iface.component_b_id) },
      latest_version: iface.latest_version,
      has_draft_changes: iface.has_draft_changes,
      services: contract.services.map((s) => ({
        name: s.name,
        messages: s.messages.map((m) => {
          const from = senderOf(iface, m.direction)
          const to = from === iface.component_a_id ? iface.component_b_id : iface.component_a_id
          return {
            id: m.id,
            name: m.name,
            flow: `${name(from)} → ${name(to)}`,
            params: m.params.map((p) => `${p.name}: ${typeSig(p.type, p.collection, p.array_size)}`),
          }
        }),
      })),
    }
  }))
  return {
    project,
    components,
    interfaces,
    types: types.map((t) => ({ id: t.id, name: t.name, kind: t.kind, ...(t.kind !== 'STRUCT' ? { base_type: t.base_type } : {}) })),
  }
}))

server.registerTool('get_interface', {
  title: 'Arayüz ayrıntısı',
  description: 'Arayüzün güncel sözleşmesi (mesaj ID\'leri ve kullandığı tiplerin tam tanımlarıyla), servis ID\'leri ve taslak durumu (son versiyona göre değişiklikler, doğrulama sorunları).',
  inputSchema: { project_id: projectId, interface_id: z.number().int() },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id, interface_id }: { project_id: number; interface_id: number }) => {
  const c = client()
  const [iface, contract, services, draft] = await Promise.all([
    findInterface(project_id, interface_id),
    c.get<Contract>(`${I(project_id, interface_id)}/versions/live`),
    c.get<Service[]>(`${I(project_id, interface_id)}/services/`),
    c.get<DraftInfo>(`${I(project_id, interface_id)}/versions/draft`),
  ])
  return {
    contract,
    service_ids: Object.fromEntries(services.map((s) => [s.name, s.id])),
    latest_version: iface.latest_version,
    contract_hash: iface.contract_hash,
    draft: { has_changes: draft.has_changes, changes: draft.changes, issues: draft.issues },
  }
}))

server.registerTool('get_types', {
  title: 'Custom type tanımları',
  description: 'Projedeki tüm STRUCT / ENUM / BITFIELD tiplerinin alanlarıyla tam tanımı.',
  inputSchema: { project_id: projectId },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id }: { project_id: number }) => {
  const types = await client().get<CustomType[]>(`${P(project_id)}/types/`)
  return types.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    ...(t.kind !== 'STRUCT' ? { base_type: t.base_type } : {}),
    fields: [...t.fields].sort((a, b) => a.order - b.order || a.id - b.id).map((f: TypeField) => (
      t.kind === 'ENUM' ? { id: f.id, name: f.name, value: f.int_value }
        : t.kind === 'BITFIELD' ? { id: f.id, name: f.name, bits: f.bit_width }
          : { id: f.id, name: f.name, type: typeSig(f.type_name ?? '?', f.collection_kind, f.array_size), ...(f.default_value ? { default: f.default_value } : {}) }
    )),
  }))
}))

server.registerTool('preview_component_code', {
  title: 'Üretilen kodu göster',
  description: 'Bir bileşen için üretilecek dosyalar. "file" verilmezse dosya listesi (ad + satır sayısı) döner; verilirse o dosyanın içeriği. Kullanıcının projesine kod yazarken sınıf/metot adlarını buradan al.',
  inputSchema: {
    project_id: projectId,
    component_id: z.number().int(),
    file: z.string().optional().describe('Dosya adı, ör. "Types.hpp"'),
  },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id, component_id, file }: { project_id: number; component_id: number; file?: string }) => {
  const { files } = await client().get<{ files: { name: string; content: string }[] }>(
    `${P(project_id)}/components/${component_id}/preview`)
  if (!file) return files.map((f) => ({ name: f.name, lines: f.content.split('\n').length }))
  const hit = files.find((f) => f.name === file) ?? files.find((f) => f.name.endsWith(file))
  if (!hit) throw new Error(`'${file}' yok. Dosyalar: ${files.map((f) => f.name).join(', ')}`)
  return `// ${hit.name}\n${hit.content}`
}))

server.registerTool('list_scenarios', {
  title: 'Test senaryoları',
  description: 'Projedeki test senaryoları. COMPONENT senaryoları bir bileşenin gözünden IN/OUT adımlarıdır, SYSTEM senaryoları bileşenler arası akıştır.',
  inputSchema: {
    project_id: projectId,
    kind: z.enum(['SYSTEM', 'COMPONENT']).optional(),
    include_steps: z.boolean().optional().describe('Adımların ham JSON\'u da dönsün (varsayılan: yalnızca özet)'),
  },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id, kind, include_steps }: { project_id: number; kind?: string; include_steps?: boolean }) => {
  const list = await client().get<Scenario[]>(`${P(project_id)}/scenarios/${kind ? `?kind=${kind}` : ''}`)
  return list.map((s) => ({
    id: s.id, kind: s.kind, component_id: s.component_id, name: s.name,
    ...(include_steps
      ? { steps: s.steps }
      : { steps: s.steps.map((st) => { const r = st as { title?: string; messageId?: number; direction?: string }; return [r.direction, r.title, `msg ${r.messageId}`].filter(Boolean).join(' · ') }) }),
  }))
}))

// --- Tasarım (taslak) ---------------------------------------------------------

server.registerTool('create_component', {
  title: 'Bileşen ekle',
  description: 'Projeye yeni bileşen ekler (EDITOR).',
  inputSchema: { project_id: projectId, name: z.string() },
}, wrap(async ({ project_id, name }: { project_id: number; name: string }) =>
  client().post<Component>(`${P(project_id)}/components/`, { name })))

server.registerTool('create_interface', {
  title: 'Arayüz ekle',
  description: 'İki bileşen arasında arayüz açar (EDITOR). Bileşen sırası mesaj yönünü belirlemez; mesaj eklerken gönderen ayrıca verilir.',
  inputSchema: {
    project_id: projectId, name: z.string(),
    component_a_id: z.number().int(), component_b_id: z.number().int(),
  },
}, wrap(async (a: { project_id: number; name: string; component_a_id: number; component_b_id: number }) =>
  client().post<Interface>(`${P(a.project_id)}/interfaces/`, { name: a.name, component_a_id: a.component_a_id, component_b_id: a.component_b_id })))

server.registerTool('add_service', {
  title: 'Servis ekle',
  description: 'Arayüze servis ekler (EDITOR). Üretilen kodda her servis ayrı sınıftır.',
  inputSchema: { project_id: projectId, interface_id: z.number().int(), name: z.string() },
}, wrap(async ({ project_id, interface_id, name }: { project_id: number; interface_id: number; name: string }) => {
  const service = await client().post<Service>(`${I(project_id, interface_id)}/services/`, { name })
  return { service, draft: await draftSummary(project_id, interface_id) }
}))

server.registerTool('add_message', {
  title: 'Mesaj ekle',
  description: 'Servise parametreleriyle birlikte mesaj ekler (EDITOR). Yön, gönderen bileşenle belirtilir. Mesaj ID\'si backend tarafından atanır ve döner.',
  inputSchema: {
    project_id: projectId, interface_id: z.number().int(), service_id: z.number().int(),
    name: z.string(),
    sender_component_id: z.number().int().describe('Mesajı gönderen bileşen (arayüzün iki ucundan biri)'),
    params: z.array(paramInput).optional().describe('Sırasıyla eklenir'),
  },
}, wrap(async (a: { project_id: number; interface_id: number; service_id: number; name: string; sender_component_id: number; params?: z.infer<typeof paramInput>[] }) => {
  const c = client()
  const iface = await findInterface(a.project_id, a.interface_id)
  const message = await c.post<Message>(`${S(a.project_id, a.interface_id, a.service_id)}/messages/`,
    { name: a.name, direction: directionFor(iface, a.sender_component_id) })
  const params: Parameter[] = []
  const failed: string[] = []
  for (const [order, p] of (a.params ?? []).entries()) {
    try {
      params.push(await c.post<Parameter>(`${M(a.project_id, a.interface_id, a.service_id, message.id)}/parameters/`, { ...p, order }))
    } catch (e) {
      failed.push(`${p.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { message, params, ...(failed.length ? { failed_params: failed } : {}), draft: await draftSummary(a.project_id, a.interface_id) }
}))

server.registerTool('update_message', {
  title: 'Mesajı düzenle',
  description: 'Mesajın adını ya da gönderenini (yönünü) değiştirir (EDITOR). ID değişmez.',
  inputSchema: {
    project_id: projectId, interface_id: z.number().int(), service_id: z.number().int(), message_id: z.number().int(),
    name: z.string().optional(),
    sender_component_id: z.number().int().optional(),
  },
}, wrap(async (a: { project_id: number; interface_id: number; service_id: number; message_id: number; name?: string; sender_component_id?: number }) => {
  const body: Record<string, unknown> = {}
  if (a.name !== undefined) body.name = a.name
  if (a.sender_component_id !== undefined) body.direction = directionFor(await findInterface(a.project_id, a.interface_id), a.sender_component_id)
  const message = await client().patch<Message>(M(a.project_id, a.interface_id, a.service_id, a.message_id), body)
  return { message, draft: await draftSummary(a.project_id, a.interface_id) }
}))

server.registerTool('add_parameter', {
  title: 'Parametre ekle',
  description: 'Mesajın sonuna parametre ekler (EDITOR).',
  inputSchema: {
    project_id: projectId, interface_id: z.number().int(), service_id: z.number().int(), message_id: z.number().int(),
    ...paramInput.shape,
  },
}, wrap(async (a: { project_id: number; interface_id: number; service_id: number; message_id: number } & z.infer<typeof paramInput>) => {
  const c = client()
  const base = `${M(a.project_id, a.interface_id, a.service_id, a.message_id)}/parameters/`
  const existing = await c.get<Parameter[]>(base)
  const order = existing.reduce((m, p) => Math.max(m, p.order + 1), 0)
  const { project_id, interface_id, service_id, message_id, ...p } = a
  void message_id; void service_id
  const parameter = await c.post<Parameter>(base, { ...p, order })
  return { parameter, draft: await draftSummary(project_id, interface_id) }
}))

server.registerTool('update_parameter', {
  title: 'Parametreyi düzenle',
  description: 'Parametrenin adını, tipini ya da koleksiyon biçimini değiştirir (EDITOR).',
  inputSchema: {
    project_id: projectId, interface_id: z.number().int(), service_id: z.number().int(), message_id: z.number().int(),
    parameter_id: z.number().int(),
    name: z.string().optional(), type_name: z.string().optional(),
    collection_kind: z.enum(['list', 'array', 'scalar']).optional().describe('scalar → koleksiyonu kaldır'),
    array_size: z.number().int().positive().optional(),
  },
}, wrap(async (a: { project_id: number; interface_id: number; service_id: number; message_id: number; parameter_id: number; name?: string; type_name?: string; collection_kind?: string; array_size?: number }) => {
  const body: Record<string, unknown> = {}
  if (a.name !== undefined) body.name = a.name
  if (a.type_name !== undefined) body.type_name = a.type_name
  if (a.collection_kind !== undefined) body.collection_kind = a.collection_kind === 'scalar' ? null : a.collection_kind
  if (a.array_size !== undefined) body.array_size = a.array_size
  const parameter = await client().patch<Parameter>(
    `${M(a.project_id, a.interface_id, a.service_id, a.message_id)}/parameters/${a.parameter_id}`, body)
  return { parameter, draft: await draftSummary(a.project_id, a.interface_id) }
}))

server.registerTool('create_type', {
  title: 'Custom type ekle',
  description: 'Proje geneline STRUCT / ENUM / BITFIELD ekler (EDITOR). ENUM alanları int_value, BITFIELD alanları bit_width, STRUCT alanları type_name ister. ENUM/BITFIELD wire tipi base_type (varsayılan uint8).',
  inputSchema: {
    project_id: projectId,
    name: z.string(),
    kind: z.enum(['STRUCT', 'ENUM', 'BITFIELD']),
    base_type: z.string().optional().describe('ENUM/BITFIELD için uint8..uint64 / int8..int64'),
    fields: z.array(fieldInput).optional(),
  },
}, wrap(async (a: { project_id: number; name: string; kind: string; base_type?: string; fields?: z.infer<typeof fieldInput>[] }) => {
  const c = client()
  const type = await c.post<CustomType>(`${P(a.project_id)}/types/`,
    { name: a.name, kind: a.kind, ...(a.base_type ? { base_type: a.base_type } : {}) })
  const failed: string[] = []
  for (const [order, f] of (a.fields ?? []).entries()) {
    try {
      await c.post(`${P(a.project_id)}/types/${type.id}/fields`, { ...f, order })
    } catch (e) {
      failed.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { type: await c.get<CustomType>(`${P(a.project_id)}/types/${type.id}`), ...(failed.length ? { failed_fields: failed } : {}) }
}))

server.registerTool('add_type_field', {
  title: 'Tipe alan ekle',
  description: 'Mevcut bir custom type\'ın sonuna alan ekler (EDITOR). Bu tipi kullanan tüm arayüzler taslak durumuna düşer.',
  inputSchema: { project_id: projectId, type_id: z.number().int(), ...fieldInput.shape },
}, wrap(async (a: { project_id: number; type_id: number } & z.infer<typeof fieldInput>) => {
  const c = client()
  const { project_id, type_id, ...f } = a
  const type = await c.get<CustomType>(`${P(project_id)}/types/${type_id}`)
  const order = type.fields.reduce((m, x) => Math.max(m, x.order + 1), 0)
  await c.post(`${P(project_id)}/types/${type_id}/fields`, { ...f, order })
  return c.get<CustomType>(`${P(project_id)}/types/${type_id}`)
}))

server.registerTool('validate_interface', {
  title: 'Arayüzü doğrula',
  description: 'Taslağın son versiyona göre değişikliklerini ve versiyon kaydını engelleyen hataları (error) / uyarıları (warning) döner. Önerilen sonraki versiyon numarası dahil.',
  inputSchema: { project_id: projectId, interface_id: z.number().int() },
  annotations: { readOnlyHint: true },
}, wrap(async ({ project_id, interface_id }: { project_id: number; interface_id: number }) =>
  client().get<DraftInfo>(`${I(project_id, interface_id)}/versions/draft`)))

// --- Test senaryoları ---------------------------------------------------------

const stepInput = z.object({
  message_id: z.number().int().describe('get_project_overview / get_interface\'teki mesaj ID\'si'),
  title: z.string().optional().describe('Adım adı (varsayılan: Servis/Mesaj)'),
  values: z.record(z.string(), z.unknown()).optional().describe(
    'Parametre adı → değer. Struct için nesne, list/array için dizi. Enum için ad ("Autonomous") ya da sayı. OUT adımında beklenen, IN adımında gönderilecek değerdir.'),
})

server.registerTool('create_scenario', {
  title: 'Test senaryosu oluştur',
  description: `Test Tool için senaryo oluşturur (VIEWER yeterli). Koşturma Yazit Test Tool sayfasından yapılır.
- kind=COMPONENT: senaryo component_id'li bileşenin gözündendir. Yön mesajdan türetilir: bileşen gönderiyorsa OUT (ajan bileşenden bu mesajı bekler ve değerleri karşılaştırır), alıyorsa IN (ajan mesajı bileşene enjekte eder).
- kind=SYSTEM: bileşenler arası akış; adımlarda yön saklanmaz. attach_component_ids verilirse senaryo o bileşenlerin kartlarına da bağlanır.`,
  inputSchema: {
    project_id: projectId,
    kind: z.enum(['COMPONENT', 'SYSTEM']),
    name: z.string(),
    component_id: z.number().int().optional().describe('kind=COMPONENT için zorunlu'),
    attach_component_ids: z.array(z.number().int()).optional().describe('kind=SYSTEM: bağlanacak bileşen kartları'),
    steps: z.array(stepInput).min(1),
  },
}, wrap(async (a: { project_id: number; kind: 'COMPONENT' | 'SYSTEM'; name: string; component_id?: number; attach_component_ids?: number[]; steps: z.infer<typeof stepInput>[] }) => {
  const c = client()
  if (a.kind === 'COMPONENT' && a.component_id === undefined) throw new Error('kind=COMPONENT için component_id gerekli')
  const [index, types] = await Promise.all([indexMessages(a.project_id), c.get<CustomType[]>(`${P(a.project_id)}/types/`)])
  const builder = new StepBuilder(types)
  const steps: StoredStep[] = a.steps.map((s, i) => {
    const ref = index.get(s.message_id)
    if (!ref) throw new Error(`Adım ${i + 1}: ${s.message_id} ID'li mesaj bu projede yok`)
    const step: StoredStep = {
      title: s.title ?? `${ref.service.name}/${ref.message.name}`,
      messageId: s.message_id,
      params: builder.params(ref.params, s.values, `adım ${i + 1}`),
    }
    if (a.kind === 'COMPONENT') {
      const { iface, message } = ref
      if (a.component_id !== iface.component_a_id && a.component_id !== iface.component_b_id) {
        throw new Error(`Adım ${i + 1}: ${ref.message.name} mesajının arayüzünde (${iface.name}) bileşen ${a.component_id} yok`)
      }
      step.direction = senderOf(iface, message.direction) === a.component_id ? 'OUT' : 'IN'
    }
    return step
  })
  const scenario = await c.post<Scenario>(`${P(a.project_id)}/scenarios/`, {
    kind: a.kind, name: a.name, steps, ...(a.kind === 'COMPONENT' ? { component_id: a.component_id } : {}),
  })
  const attached: number[] = []
  if (a.kind === 'SYSTEM') {
    for (const cid of a.attach_component_ids ?? []) {
      await c.post(`${P(a.project_id)}/components/${cid}/scenario-entries/`, { scenario_id: scenario.id })
      attached.push(cid)
    }
  }
  return {
    scenario: { id: scenario.id, kind: scenario.kind, name: scenario.name, component_id: scenario.component_id },
    steps: steps.map((s) => [s.direction, s.title].filter(Boolean).join(' · ')),
    ...(attached.length ? { attached_component_ids: attached } : {}),
    ...(builder.warnings.length ? { warnings: builder.warnings } : {}),
  }
}))

// ---------------------------------------------------------------------------

if (process.argv.includes('--version')) {
  console.log(VERSION)
  process.exit(0)
}

const transport = new StdioServerTransport()
await server.connect(transport)
console.error(`yazit-mcp ${VERSION} hazır${api ? '' : ' (YAZIT_URL / YAZIT_TOKEN eksik)'}`)
