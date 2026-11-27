import type { Interface, ProjectRelease } from '../api/types'

/**
 * Bir arayüzün seçili proje sürümüne göre durumu.
 * - none:     sürüm seçili değil (rozet gösterilmez)
 * - ok:       sürümdeki versiyon en güncel ve taslak değişiklik yok
 * - outdated: sürümdeki versiyon en güncel değil ya da taslak değişiklik var
 * - missing:  arayüz bu sürümde yok
 */
export type ReleaseStatus = 'none' | 'ok' | 'outdated' | 'missing'

export interface InterfaceReleaseInfo {
  status: ReleaseStatus
  /** Sürümdeki versiyon numarası */
  inRelease: number | null
  /** Rozet ipucu */
  message: string
}

export function interfaceReleaseInfo(iface: Interface, release: ProjectRelease | null): InterfaceReleaseInfo {
  if (!release) return { status: 'none', inRelease: null, message: '' }
  const entry = release.entries.find((e) => e.interface_id === iface.id)
  if (!entry) {
    return { status: 'missing', inRelease: null, message: `${iface.name}: ${release.name} sürümünde yok` }
  }
  const parts: string[] = []
  if (iface.latest_version !== null && entry.number !== iface.latest_version) {
    parts.push(`sürümde v${entry.number}, güncel v${iface.latest_version}`)
  }
  if (iface.has_draft_changes) parts.push('kaydedilmemiş değişiklik var')
  if (parts.length === 0) {
    return { status: 'ok', inRelease: entry.number, message: `${iface.name}: ${release.name} sürümüyle uyumlu (v${entry.number})` }
  }
  return { status: 'outdated', inRelease: entry.number, message: `${iface.name}: ${parts.join(', ')}` }
}

/** Bileşenin uyumsuz arayüzlerinin ipuçları (boşsa bileşen sürümle uyumlu). */
export function componentReleaseWarnings(
  componentId: number,
  interfaces: Interface[],
  release: ProjectRelease | null,
): string[] {
  if (!release) return []
  return interfaces
    .filter((i) => i.component_a_id === componentId || i.component_b_id === componentId)
    .map((i) => interfaceReleaseInfo(i, release))
    .filter((info) => info.status === 'outdated' || info.status === 'missing')
    .map((info) => info.message)
}

/** Arayüz adının yanındaki versiyon etiketi: "v5", "v5 •" (taslak), "taslak" (hiç versiyon yok). */
export function versionLabel(iface: Interface): string {
  if (iface.latest_version === null) return 'taslak'
  return iface.has_draft_changes ? `v${iface.latest_version} •` : `v${iface.latest_version}`
}

/** UTC ISO zamanı yerel "27.11.2026 14:32" biçiminde. */
export function formatVersionDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
