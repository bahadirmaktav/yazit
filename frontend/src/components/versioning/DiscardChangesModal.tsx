import { useEffect, useState } from 'react'
import { Link2, Loader2, Shapes, Undo2 } from 'lucide-react'

import { apiErrorMessage, versionsApi } from '../../api/client'
import type { DiscardPreview, Interface } from '../../api/types'
import Modal from '../ui/Modal'
import { btnDanger, btnGhost, sectionLabel } from '../ui/styles'
import { KIND_TONE, TARGET_LABEL } from './SaveVersionModal'

interface Props {
  open: boolean
  projectId: number
  iface: Interface
  onClose: () => void
  onDiscarded: () => void
}

/** "Değişiklikleri geri al": kaydedilmemiş taslağı atıp arayüzü son versiyona döndürür. */
export default function DiscardChangesModal({ open, projectId, iface, onClose, onDiscarded }: Props) {
  const [preview, setPreview] = useState<DiscardPreview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setPreview(null)
    setError('')
    versionsApi.discardPreview(projectId, iface.id)
      .then((res) => setPreview(res.data))
      .catch((err) => setError(apiErrorMessage(err, 'Geri alma bilgisi alınamadı')))
  }, [open, projectId, iface.id])

  const canDiscard = !!preview?.has_changes && !busy

  const handleDiscard = async () => {
    if (!canDiscard) return
    setBusy(true)
    setError('')
    try {
      await versionsApi.discard(projectId, iface.id)
      onDiscarded()
      onClose()
    } catch (err) {
      setError(apiErrorMessage(err, 'Değişiklikler geri alınamadı'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal tone="light" size="lg" open={open} onClose={onClose} title={`${iface.name} — değişiklikleri geri al`}>
      {!preview && !error && (
        <div className="flex items-center gap-2 text-sm text-ink-soft py-6 justify-center">
          <Loader2 size={15} className="animate-spin" /> Hazırlanıyor…
        </div>
      )}

      {preview && (
        <div className="space-y-5">
          <p className="text-sm text-ink-soft">
            Arayüz <span className="font-semibold text-ink">v{preview.version}</span> haline döner;
            {' '}aşağıdaki kaydedilmemiş değişiklikler silinir. Bu işlem geri alınamaz.
          </p>

          {!preview.has_changes && (
            <p className="text-sm rounded-lg border border-edge bg-canvas px-3 py-2 text-ink-soft">
              v{preview.version} sürümünden bu yana değişiklik yok.
            </p>
          )}

          {preview.changes.length > 0 && (
            <section>
              <p className={`${sectionLabel} mb-2`}>Geri alınacak değişiklikler · {preview.changes.length}</p>
              <ul className="max-h-56 overflow-y-auto divide-y divide-edge rounded-lg border border-edge">
                {preview.changes.map((c, n) => (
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

          {preview.restored_types.length > 0 && (
            <p className="flex gap-2 text-sm text-ink-soft">
              <Shapes size={15} className="flex-shrink-0 mt-0.5 text-brand" />
              <span>
                Ortak {preview.restored_types.length > 1 ? 'tipler' : 'tip'}{' '}
                <span className="font-medium text-ink">{preview.restored_types.join(', ')}</span>{' '}
                v{preview.version}'deki tanımına döner (silinmişse yeniden oluşturulur).
              </span>
            </p>
          )}

          {preview.affected_interfaces.length > 0 && (
            <section>
              <p className={`${sectionLabel} mb-2`}>Etkilenen diğer arayüzler</p>
              <ul className="space-y-1.5">
                {preview.affected_interfaces.map((a) => (
                  <li key={a.id} className="flex gap-2 text-sm rounded-lg bg-amber-50 border border-amber-200/70 px-3 py-2 text-amber-900">
                    <Link2 size={15} className="flex-shrink-0 mt-0.5" />
                    <span><span className="font-semibold">{a.name}</span>: {a.reasons.join('; ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}

      <div className="flex gap-2 justify-end mt-6">
        <button onClick={onClose} className={btnGhost}>Vazgeç</button>
        <button onClick={handleDiscard} disabled={!canDiscard} className={`${btnDanger} disabled:opacity-50 disabled:cursor-not-allowed`}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
          {preview ? `v${preview.version}'e geri dön` : 'Geri al'}
        </button>
      </div>
    </Modal>
  )
}
