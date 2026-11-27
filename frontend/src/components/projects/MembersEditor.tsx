import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, UserPlus, X } from 'lucide-react'
import { apiErrorMessage, usersApi } from '../../api/client'
import type { ProjectMember, ProjectRole, UserSummary } from '../../api/types'
import { ROLE_HINT, ROLE_LABEL, ROLES } from '../../lib/roles'
import { btnPrimary, iconBtnDanger, inputCls, labelCls } from '../ui/styles'

interface Props {
  members: ProjectMember[]
  /** Oturumdaki kullanıcı — kendi satırı kaldırılamaz. */
  currentUserId: number | null
  /** Sahip olmayanlar listeyi yalnızca görür. */
  readOnly?: boolean
  /** Oluşturma ekranı: kendi rolü sabit (sahip). */
  lockSelf?: boolean
  onAdd: (user: UserSummary, role: ProjectRole) => Promise<void> | void
  onRoleChange: (userId: number, role: ProjectRole) => Promise<void> | void
  onRemove: (userId: number) => Promise<void> | void
}

const selectCls =
  'h-9 bg-canvas border border-edge rounded-lg px-2 text-sm text-ink focus:outline-none ' +
  'focus:bg-white focus:border-brand-focus focus:ring-4 focus:ring-brand-focus/15 transition ' +
  'disabled:opacity-60 disabled:cursor-not-allowed'

/** Proje üyeleri: kullanıcı adı arama + rol seçimi ve mevcut üyelerin listesi. */
export default function MembersEditor({
  members, currentUserId, readOnly = false, lockSelf = false, onAdd, onRoleChange, onRemove,
}: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<UserSummary[]>([])
  const [picked, setPicked] = useState<UserSummary | null>(null)
  const [role, setRole] = useState<ProjectRole>('VIEWER')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)

  const memberIds = useMemo(() => new Set(members.map((m) => m.user_id)), [members])
  const ownerCount = members.filter((m) => m.role === 'OWNER').length

  // Kullanıcı adı önerileri (300 ms debounce); mevcut üyeler elenir
  useEffect(() => {
    if (readOnly || picked) return
    const q = query.trim()
    if (!q) { setResults([]); return }
    const t = setTimeout(() => {
      usersApi.search(q)
        .then((r) => setResults(r.data.filter((u) => !memberIds.has(u.id))))
        .catch(() => setResults([]))
    }, 300)
    return () => clearTimeout(t)
  }, [query, picked, memberIds, readOnly])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const run = async (fn: () => Promise<void> | void) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      return true
    } catch (err) {
      setError(apiErrorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const choose = (u: UserSummary) => {
    setPicked(u)
    setQuery(u.username)
    setOpen(false)
  }

  const handleAdd = async () => {
    // Tam adı yazıp seçmeden "Ekle"ye basılırsa birebir eşleşeni al
    const user = picked ?? results.find((u) => u.username === query.trim()) ?? null
    if (!user) { setError('Listeden bir kullanıcı seç'); return }
    if (await run(() => onAdd(user, role))) {
      setPicked(null)
      setQuery('')
      setResults([])
    }
  }

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div>
          <label className={labelCls}>Üye ekle</label>
          <div className="flex gap-2">
            <div ref={boxRef} className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-mute pointer-events-none" />
              <input
                value={query}
                onChange={(e) => { setQuery(e.target.value); setPicked(null); setOpen(true); setError('') }}
                onFocus={() => setOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (open && !picked && results[0]) choose(results[0])
                    else handleAdd()
                  }
                  if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
                }}
                placeholder="Kullanıcı adı ara"
                className={`${inputCls} !h-9 pl-9`}
              />
              {open && !picked && query.trim() && (
                <div className="absolute left-0 right-0 mt-1 z-20 max-h-52 overflow-y-auto rounded-lg border border-edge
                                bg-white p-1 shadow-[0_20px_50px_-15px_rgba(30,27,75,0.35)]">
                  {results.length === 0 ? (
                    <div className="px-3 py-2 text-sm text-ink-mute">Eşleşen kullanıcı yok</div>
                  ) : results.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => choose(u)}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-sm text-ink
                                 hover:bg-canvas text-left"
                    >
                      <Avatar name={u.username} />
                      {u.username}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <select value={role} onChange={(e) => setRole(e.target.value as ProjectRole)} className={selectCls}
                    title={ROLE_HINT[role]}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
            <button type="button" onClick={handleAdd} disabled={busy || !query.trim()} className={btnPrimary}>
              <UserPlus size={15} /> Ekle
            </button>
          </div>
          <p className="mt-1.5 text-xs text-ink-mute">{ROLE_LABEL[role]}: {ROLE_HINT[role]}</p>
        </div>
      )}

      {error && <p className="text-xs text-rose-600">{error}</p>}

      <div>
        <div className={labelCls}>Üyeler ({members.length})</div>
        <ul className="divide-y divide-edge rounded-lg border border-edge max-h-64 overflow-y-auto">
          {members.map((m) => {
            const self = m.user_id === currentUserId
            const lastOwner = m.role === 'OWNER' && ownerCount <= 1
            return (
              <li key={m.user_id} className="flex items-center gap-2.5 px-3 py-2">
                <Avatar name={m.username} />
                <span className="flex-1 min-w-0 truncate text-sm text-ink">
                  {m.username}
                  {self && <span className="ml-1.5 text-xs text-ink-mute">(sen)</span>}
                </span>
                {readOnly ? (
                  <span className="text-xs font-medium text-ink-soft">{ROLE_LABEL[m.role]}</span>
                ) : (
                  <>
                    <select
                      value={m.role}
                      disabled={busy || lastOwner || (self && lockSelf)}
                      title={self && lockSelf ? 'Projeyi oluşturan kişi sahip olur' : lastOwner ? 'Projede en az bir sahip kalmalı' : ROLE_HINT[m.role]}
                      onChange={(e) => run(() => onRoleChange(m.user_id, e.target.value as ProjectRole))}
                      className={selectCls}
                    >
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                    <button
                      type="button"
                      disabled={busy || self || lastOwner}
                      onClick={() => run(() => onRemove(m.user_id))}
                      title={self ? 'Kendini çıkaramazsın' : lastOwner ? 'Projede en az bir sahip kalmalı' : 'Üyeyi çıkar'}
                      className={`${iconBtnDanger} disabled:opacity-30 disabled:pointer-events-none`}
                    >
                      <X size={15} />
                    </button>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="w-6 h-6 flex-none rounded-full bg-indigo-50 ring-1 ring-indigo-100 text-brand text-[11px]
                     font-bold flex items-center justify-center uppercase">
      {name.slice(0, 1)}
    </span>
  )
}
