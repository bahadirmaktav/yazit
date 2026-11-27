import { useEffect, useState } from 'react'
import { AlertTriangle, CircleAlert, GitCommitHorizontal, Link2, Loader2 } from 'lucide-react'

import { apiErrorMessage, versionsApi } from '../../api/client'
import type { ContractChange, Interface, InterfaceDraft } from '../../api/types'
import Modal from '../ui/Modal'
import { btnGhost, btnPrimary, inputCls, labelCls, sectionLabel } from '../ui/styles'

interface Props {
  open: boolean
  projectId: number
  iface: Interface
  onClose: () => void
  onSaved: () => void
}

export const KIND_TONE: Record<ContractChange['kind'], { label: string; cls: string }> = {
  added:   { label: 'Eklendi',   cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/70' },
  removed: { label: 'Silindi',   cls: 'bg-rose-50 text-rose-700 border-rose-200/70' },
  changed: { label: 'Değişti',   cls: 'bg-amber-50 text-amber-700 border-amber-200/70' },
}

export const TARGET_LABEL: Record<ContractChange['target'], string> = {
  interface: 'Arayüz', component: 'Bileşen', service: 'Servis', message: 'Mesaj', type: 'Tip',
}

/** "Versiyonu kaydet": taslağı özetler, hataları gösterir ve yeni versiyonu dondurur. */
export default function SaveVersionModal({ open, projectId, iface, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<InterfaceDraft | null>(null)
  const [number, setNumber] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDraft(null)
    setError('')
    setNote('')
    versionsApi.draft(projectId, iface.id)
      .then((res) => {
        setDraft(res.data)
        setNumber(String(res.data.suggested_number))
      })
      .catch((err) => setError(apiErrorMessage(err, 'Taslak bilgisi alınamadı')))
  }, [open, projectId, iface.id])

  const errors = draft?.issues.filter((i) => i.level === 'error') ?? []
  const warnings = draft?.issues.filter((i) => i.level === 'warning') ?? []
  const parsed = Number(number)
  const minNumber = (draft?.latest_version ?? 0) + 1
  const numberValid = Number.isInteger(parsed) && parsed >= minNumber
  const canSave = !!draft && draft.has_changes && errors.length === 0 && numberValid && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      await versionsApi.create(projectId, iface.id, { number: parsed, note: note.trim() })
      onSaved()
      onClose()
    } catch (err) {
      setError(apiErrorMessage(err, 'Versiyon kaydedilemedi'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal tone="light" size="lg" open={open} onClose={onClose} title={`${iface.name} — versiyonu kaydet`}>
      {!draft && !error && (
        <div className="flex items-center gap-2 text-sm text-ink-soft py-6 justify-center">
          <Loader2 size={15} className="animate-spin" /> Taslak hazırlanıyor…
        </div>
      )}

      {draft && (
        <div className="space-y-5">
          <p className="text-sm text-ink-soft">
            {draft.latest_version === null
              ? 'Bu arayüzün henüz kaydedilmiş bir versiyonu yok. İlk versiyon, güncel hali dondurur.'
              : <>Son kaydedilen versiyon <span className="font-semibold text-ink">v{draft.latest_version}</span>.
                 {' '}Aşağıdaki değişiklikler yeni versiyona girecek.</>}
          </p>

          {!draft.has_changes && (
            <p className="text-sm rounded-lg border border-edge bg-canvas px-3 py-2 text-ink-soft">
              v{draft.latest_version} sürümünden bu yana değişiklik yok.
            </p>
          )}

          {errors.length > 0 && (
            <section>
              <p className={`${sectionLabel} !text-rose-600 mb-2`}>Kaydı engelleyen hatalar · {errors.length}</p>
              <ul className="space-y-1.5">
                {errors.map((i, n) => (
                  <li key={n} className="flex gap-2 text-sm rounded-lg bg-rose-50 border border-rose-200/70 px-3 py-2 text-rose-800">
                    <CircleAlert size={15} className="flex-shrink-0 mt-0.5" />
                    <span><span className="font-mono text-xs text-rose-600">{i.path}</span> — {i.message}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {draft.affected_interfaces.length > 0 && (
            <section>
              <p className={`${sectionLabel} mb-2`}>Etkilenen diğer arayüzler</p>
              <ul className="space-y-1.5">
                {draft.affected_interfaces.map((a) => (
                  <li key={a.id} className="flex gap-2 text-sm rounded-lg bg-amber-50 border border-amber-200/70 px-3 py-2 text-amber-900">
                    <Link2 size={15} className="flex-shrink-0 mt-0.5" />
                    <span>
                      <span className="font-semibold">{a.name}</span> arayüzü de {a.types.join(', ')} tipini kullanıyor;
                      {' '}o arayüz için de yeni versiyon kaydetmen gerekecek.
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {draft.changes.length > 0 && (
            <section>
              <p className={`${sectionLabel} mb-2`}>Değişiklikler · {draft.changes.length}</p>
              <ul className="max-h-56 overflow-y-auto divide-y divide-edge rounded-lg border border-edge">
                {draft.changes.map((c, n) => (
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
            </section>
          )}

          {warnings.length > 0 && (
            <section>
              <p className={`${sectionLabel} mb-2`}>Uyarılar</p>
              <ul className="space-y-1">
                {warnings.map((i, n) => (
                  <li key={n} className="flex gap-2 text-xs text-amber-800">
                    <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
                    <span><span className="font-mono">{i.path}</span> — {i.message}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {draft.has_changes && errors.length === 0 && (
            <div className="grid grid-cols-[120px_1fr] gap-3">
              <div>
                <label className={labelCls}>Versiyon</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-mute">v</span>
                  <input
                    type="number"
                    min={minNumber}
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    className={`${inputCls} pl-6`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Not (opsiyonel)</label>
                <input
                  value={note}
                  placeholder="Örn. Hız komutuna ivme eklendi"
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSave()}
                  className={inputCls}
                />
              </div>
              {!numberValid && (
                <p className="col-span-2 -mt-1 text-xs text-rose-600">Versiyon numarası en az {minNumber} olmalı.</p>
              )}
              {numberValid && parsed > draft.suggested_number && (
                <p className="col-span-2 -mt-1 text-xs text-ink-mute">
                  v{draft.suggested_number}–v{parsed - 1} atlanacak.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}

      <div className="flex gap-2 justify-end mt-6">
        <button onClick={onClose} className={btnGhost}>İptal</button>
        <button onClick={handleSave} disabled={!canSave} className={btnPrimary}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : <GitCommitHorizontal size={14} />}
          {draft && numberValid ? `v${parsed} olarak kaydet` : 'Kaydet'}
        </button>
      </div>
    </Modal>
  )
}
