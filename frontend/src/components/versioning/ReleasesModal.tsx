import { useEffect, useState } from 'react'
import { Plus, Tag, Trash2 } from 'lucide-react'

import { apiErrorMessage, releasesApi, versionsApi } from '../../api/client'
import type { Component, Interface, InterfaceVersion, ProjectRelease } from '../../api/types'
import { formatVersionDate, interfaceReleaseInfo } from '../../lib/versionStatus'
import Modal from '../ui/Modal'
import { btnPrimary, iconBtnDanger, inputCls, labelCls, sectionLabel } from '../ui/styles'

interface Props {
  open: boolean
  projectId: number
  interfaces: Interface[]
  components: Component[]
  releases: ProjectRelease[]
  selectedId: number | null
  onSelect: (id: number | null) => void
  onChanged: () => Promise<void> | void
  onClose: () => void
  /** Okuyucu: sürümler ve seçili versiyonlar görünür, değiştirilemez. */
  readOnly?: boolean
}

/** Proje sürümleri: oluştur, adlandır, her arayüz için versiyon seç. Seçimler her zaman düzenlenebilir. */
export default function ReleasesModal({
  open, projectId, interfaces, components, releases, selectedId, onSelect, onChanged, onClose, readOnly = false,
}: Props) {
  const [versions, setVersions] = useState<Record<number, InterfaceVersion[]>>({})
  const [newName, setNewName] = useState('')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const release = releases.find((r) => r.id === selectedId) ?? null

  useEffect(() => {
    if (!open) return
    setError('')
    Promise.all(interfaces.map((i) => versionsApi.list(projectId, i.id).then((res) => [i.id, res.data] as const)))
      .then((pairs) => setVersions(Object.fromEntries(pairs)))
  }, [open, projectId, interfaces])

  useEffect(() => {
    setName(release?.name ?? '')
    setNote(release?.note ?? '')
  }, [release?.id, release?.name, release?.note])

  const run = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
      await onChanged()
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  const handleCreate = () => {
    const n = newName.trim()
    if (!n) return
    run(async () => {
      const res = await releasesApi.create(projectId, { name: n })
      setNewName('')
      onSelect(res.data.id)
    })
  }

  const saveMeta = () => {
    if (!release) return
    if (name.trim() === release.name && note.trim() === release.note) return
    run(() => releasesApi.update(projectId, release.id, { name: name.trim(), note: note.trim() }))
  }

  const handleDelete = () => {
    if (!release || !confirm(`"${release.name}" sürümünü silmek istiyor musunuz? Arayüz versiyonları silinmez.`)) return
    run(async () => {
      await releasesApi.delete(projectId, release.id)
      onSelect(releases.find((r) => r.id !== release.id)?.id ?? null)
    })
  }

  const setEntry = (interfaceId: number, versionId: number | null) => {
    if (!release) return
    run(() => releasesApi.setEntries(projectId, release.id, [{ interface_id: interfaceId, interface_version_id: versionId }]))
  }

  const compName = (id: number) => components.find((c) => c.id === id)?.name ?? '?'

  return (
    <Modal tone="light" size="xl" open={open} onClose={onClose} title="Proje sürümleri">
      <div className="grid grid-cols-[200px_1fr] gap-5 min-h-[320px]">
        {/* Sürüm listesi */}
        <div className="flex flex-col gap-2 border-r border-edge pr-4">
          {!readOnly && <div className="flex gap-1.5">
            <input
              value={newName}
              placeholder="Örn. 2.3.0"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              className={`${inputCls} !h-8 text-xs`}
            />
            <button onClick={handleCreate} disabled={!newName.trim()} title="Yeni sürüm (arayüzlerin en güncel versiyonlarıyla)"
              className={`${btnPrimary} !h-8 !px-2.5`}>
              <Plus size={14} />
            </button>
          </div>}
          <div className="flex flex-col gap-0.5 overflow-y-auto">
            {releases.length === 0 && <p className="text-xs text-ink-mute px-1 py-2">Henüz sürüm yok.</p>}
            {releases.map((r) => (
              <button
                key={r.id}
                onClick={() => onSelect(r.id)}
                className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm border transition-colors
                  ${r.id === selectedId ? 'bg-brand/[0.06] border-brand-focus/40 text-ink' : 'border-transparent text-ink hover:bg-canvas'}`}
              >
                <Tag size={13} className={r.id === selectedId ? 'text-brand-focus' : 'text-ink-mute'} />
                <span className="font-medium truncate">{r.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Seçili sürüm */}
        {!release ? (
          <div className="flex items-center justify-center text-sm text-ink-soft text-center px-6">
            {readOnly
              ? 'Ayrıntılarını görmek için soldan bir sürüm seç.'
              : 'Bir sürüm seç ya da soldan yeni bir sürüm oluştur. Yeni sürüm, her arayüzün en güncel kaydedilmiş versiyonuyla başlar.'}
          </div>
        ) : (
          <fieldset disabled={readOnly} className="min-w-0 space-y-4">
            <div className="grid grid-cols-[160px_1fr_auto] gap-3 items-end">
              <div>
                <label className={labelCls}>Sürüm adı</label>
                <input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveMeta}
                  onKeyDown={(e) => e.key === 'Enter' && saveMeta()} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Not</label>
                <input value={note} placeholder="Opsiyonel" onChange={(e) => setNote(e.target.value)} onBlur={saveMeta}
                  onKeyDown={(e) => e.key === 'Enter' && saveMeta()} className={inputCls} />
              </div>
              {readOnly ? <span /> : (
                <button onClick={handleDelete} title="Sürümü sil" className={`${iconBtnDanger} mb-2`}>
                  <Trash2 size={16} />
                </button>
              )}
            </div>

            <div>
              <p className={`${sectionLabel} mb-2`}>Arayüz versiyonları</p>
              <div className="rounded-lg border border-edge divide-y divide-edge">
                {interfaces.length === 0 && <p className="text-xs text-ink-mute px-3 py-2">Projede arayüz yok.</p>}
                {interfaces.map((iface) => {
                  const entry = release.entries.find((e) => e.interface_id === iface.id)
                  const list = versions[iface.id] ?? []
                  const info = interfaceReleaseInfo(iface, release)
                  const tone = info.status === 'ok'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                    : 'bg-amber-50 text-amber-700 border-amber-200/70'
                  const statusText = info.status === 'ok' ? 'Güncel'
                    : info.status === 'missing' ? 'Sürümde yok'
                    : iface.latest_version !== null && entry && entry.number !== iface.latest_version ? `Güncel v${iface.latest_version}`
                    : 'Kaydedilmemiş değişiklik'
                  return (
                    <div key={iface.id} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink truncate">{iface.name}</p>
                        <p className="text-xs text-ink-mute truncate">
                          {compName(iface.component_a_id)} ↔ {compName(iface.component_b_id)}
                        </p>
                      </div>
                      <span className={`flex-shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${tone}`}>
                        {statusText}
                      </span>
                      <select
                        value={entry?.interface_version_id ?? ''}
                        disabled={list.length === 0}
                        onChange={(e) => setEntry(iface.id, e.target.value ? Number(e.target.value) : null)}
                        className={`${inputCls} !h-8 !w-56 text-xs ${entry && entry.number !== iface.latest_version ? '!border-amber-300' : ''}`}
                        title={list.length === 0 ? 'Bu arayüzün kaydedilmiş versiyonu yok' : undefined}
                      >
                        <option value="">{list.length === 0 ? 'Versiyon yok' : '— Sürümde değil —'}</option>
                        {list.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.number} · {formatVersionDate(v.created_at)}{v.number === iface.latest_version ? ' (güncel)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )
                })}
              </div>
            </div>
          </fieldset>
        )}
      </div>
      {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}
    </Modal>
  )
}
