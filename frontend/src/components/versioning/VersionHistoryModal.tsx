import { useEffect, useState } from 'react'
import { GitCommitHorizontal, Loader2, PencilLine } from 'lucide-react'

import { apiErrorMessage, versionsApi } from '../../api/client'
import type { ContractChange, Interface, InterfaceVersion, VersionCompare } from '../../api/types'
import { formatVersionDate } from '../../lib/versionStatus'
import Modal from '../ui/Modal'
import { inputCls, sectionLabel } from '../ui/styles'

interface Props {
  open: boolean
  projectId: number
  iface: Interface
  onClose: () => void
}

const KIND_TONE: Record<ContractChange['kind'], { label: string; cls: string }> = {
  added:   { label: 'Eklendi', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/70' },
  removed: { label: 'Silindi', cls: 'bg-rose-50 text-rose-700 border-rose-200/70' },
  changed: { label: 'Değişti', cls: 'bg-amber-50 text-amber-700 border-amber-200/70' },
}

const TARGET_LABEL: Record<ContractChange['target'], string> = {
  interface: 'Arayüz', component: 'Bileşen', service: 'Servis', message: 'Mesaj', type: 'Tip',
}

/** Seçili öğe: kaydedilmiş bir versiyon ya da güncel (kaydedilmemiş) hal */
type Target = { kind: 'version'; id: number } | { kind: 'draft' }
/** Karşılaştırma tabanı: bir versiyon id'si ya da boş sözleşme */
type Base = number | 'empty'

/** Arayüzün versiyon geçmişi ve iki versiyon (ya da güncel hal) arasındaki farklar. */
export default function VersionHistoryModal({ open, projectId, iface, onClose }: Props) {
  const [versions, setVersions] = useState<InterfaceVersion[] | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [base, setBase] = useState<Base>('empty')
  const [result, setResult] = useState<VersionCompare | null>(null)
  const [error, setError] = useState('')

  // Versiyonlar yeni → eski sıralı gelir
  const previousOf = (t: Target, list: InterfaceVersion[]): Base => {
    if (t.kind === 'draft') return list[0]?.id ?? 'empty'
    const idx = list.findIndex((v) => v.id === t.id)
    return list[idx + 1]?.id ?? 'empty'
  }

  const select = (t: Target, list = versions ?? []) => {
    setTarget(t)
    setBase(previousOf(t, list))
  }

  useEffect(() => {
    if (!open) return
    setVersions(null)
    setResult(null)
    setError('')
    versionsApi.list(projectId, iface.id)
      .then((res) => {
        setVersions(res.data)
        const first: Target | null = iface.has_draft_changes ? { kind: 'draft' }
          : res.data[0] ? { kind: 'version', id: res.data[0].id } : null
        if (first) select(first, res.data)
        else setTarget(null)
      })
      .catch((err) => setError(apiErrorMessage(err, 'Versiyonlar alınamadı')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId, iface.id])

  useEffect(() => {
    if (!open || !target) return
    setResult(null)
    setError('')
    versionsApi.compare(projectId, iface.id, base === 'empty' ? null : base, target.kind === 'draft' ? null : target.id)
      .then((res) => setResult(res.data))
      .catch((err) => setError(apiErrorMessage(err, 'Karşılaştırma yapılamadı')))
  }, [open, projectId, iface.id, target, base])

  const list = versions ?? []
  const selectedVersion = target?.kind === 'version' ? list.find((v) => v.id === target.id) : undefined
  // Taban yalnızca seçilenden eski versiyonlar olabilir
  const baseOptions = target?.kind === 'version'
    ? list.filter((v) => selectedVersion && v.number < selectedVersion.number)
    : list

  return (
    <Modal tone="light" size="xl" open={open} onClose={onClose} title={`${iface.name} — versiyon geçmişi`}>
      <div className="grid grid-cols-[230px_1fr] gap-5 min-h-[340px]">
        {/* Versiyon listesi */}
        <div className="flex flex-col gap-0.5 border-r border-edge pr-4 overflow-y-auto max-h-[60vh]">
          {!versions && !error && (
            <p className="flex items-center gap-2 text-xs text-ink-mute px-1 py-2">
              <Loader2 size={13} className="animate-spin" /> Yükleniyor…
            </p>
          )}
          {iface.has_draft_changes && versions && (
            <button
              onClick={() => select({ kind: 'draft' })}
              className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-left border transition-colors
                ${target?.kind === 'draft' ? 'bg-amber-50 border-amber-200' : 'border-transparent hover:bg-canvas'}`}
            >
              <PencilLine size={13} className="mt-0.5 text-amber-600 flex-shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">Güncel hal</span>
                <span className="block text-[11px] text-ink-mute">kaydedilmemiş değişiklikler</span>
              </span>
            </button>
          )}
          {versions && list.length === 0 && (
            <p className="text-xs text-ink-mute px-1 py-2">Henüz kaydedilmiş versiyon yok.</p>
          )}
          {list.map((v) => {
            const active = target?.kind === 'version' && target.id === v.id
            return (
              <button
                key={v.id}
                onClick={() => select({ kind: 'version', id: v.id })}
                className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-left border transition-colors
                  ${active ? 'bg-brand/[0.06] border-brand-focus/40' : 'border-transparent hover:bg-canvas'}`}
              >
                <GitCommitHorizontal size={13} className={`mt-0.5 flex-shrink-0 ${active ? 'text-brand-focus' : 'text-ink-mute'}`} />
                <span className="min-w-0">
                  <span className="block text-sm text-ink">
                    <span className="font-semibold font-mono">v{v.number}</span>
                    <span className="text-[11px] text-ink-mute"> · {formatVersionDate(v.created_at)}</span>
                  </span>
                  {(v.note || v.created_by) && (
                    <span className="block text-[11px] text-ink-soft truncate">
                      {v.note}{v.note && v.created_by ? ' · ' : ''}{v.created_by && <span className="text-ink-mute">{v.created_by}</span>}
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>

        {/* Farklar */}
        <div className="min-w-0 space-y-4">
          {target && (
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={sectionLabel}>Karşılaştırılan</label>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {target.kind === 'draft' ? 'Güncel hal' : `v${selectedVersion?.number ?? '?'}`}
                </p>
              </div>
              <div className="w-48">
                <label className={sectionLabel}>Taban</label>
                <select
                  value={base}
                  onChange={(e) => setBase(e.target.value === 'empty' ? 'empty' : Number(e.target.value))}
                  className={`${inputCls} !h-8 mt-1 text-xs`}
                >
                  <option value="empty">Boş (ilk hal)</option>
                  {baseOptions.map((v) => <option key={v.id} value={v.id}>v{v.number} · {formatVersionDate(v.created_at)}</option>)}
                </select>
              </div>
              {selectedVersion && (
                <p className="ml-auto text-[11px] text-ink-mute font-mono" title={selectedVersion.contract_hash}>
                  hash {selectedVersion.contract_hash.slice(0, 12)}…
                </p>
              )}
            </div>
          )}

          {error && <p className="text-sm text-rose-600">{error}</p>}
          {target && !result && !error && (
            <p className="flex items-center gap-2 text-sm text-ink-soft"><Loader2 size={14} className="animate-spin" /> Karşılaştırılıyor…</p>
          )}
          {result && result.changes.length === 0 && (
            <p className="text-sm rounded-lg border border-edge bg-canvas px-3 py-2 text-ink-soft">Fark yok.</p>
          )}
          {result && result.changes.length > 0 && (
            <ul className="max-h-[50vh] overflow-y-auto divide-y divide-edge rounded-lg border border-edge">
              {result.changes.map((c, n) => (
                <li key={n} className="flex items-start gap-2 px-3 py-2 text-sm">
                  <span className={`flex-shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${KIND_TONE[c.kind].cls}`}>
                    {KIND_TONE[c.kind].label}
                  </span>
                  <span className="min-w-0">
                    <span className="text-ink-mute text-xs">{TARGET_LABEL[c.target]}</span>{' '}
                    <span className="font-medium text-ink">{c.name}</span>
                    {c.detail && <span className="block text-xs text-ink-soft font-mono break-words">{c.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!target && versions && (
            <p className="text-sm text-ink-soft">Bu arayüzün henüz kaydedilmiş versiyonu ya da değişikliği yok.</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
