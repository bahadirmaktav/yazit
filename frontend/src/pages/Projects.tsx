import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Bot, Boxes, ChevronDown, LogOut, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { apiErrorMessage, authApi, membersApi, projectsApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import type { Project, ProjectMember, ProjectRole } from '../api/types'
import Modal from '../components/ui/Modal'
import Logo from '../components/ui/Logo'
import MembersEditor from '../components/projects/MembersEditor'
import { ROLE_LABEL, isOwner } from '../lib/roles'

const inputClass =
  'w-full bg-canvas border border-edge rounded-lg px-3.5 py-2.5 text-[15px] text-ink ' +
  'placeholder-ink-mute focus:outline-none focus:bg-white focus:border-brand-focus ' +
  'focus:ring-4 focus:ring-brand-focus/15 transition'

const primaryBtn =
  'inline-flex items-center justify-center gap-1.5 h-10 rounded-lg px-4 text-sm font-semibold ' +
  'bg-brand hover:bg-brand-hover text-white shadow-[0_10px_24px_-12px_rgba(46,42,120,0.8)] ' +
  'transition disabled:opacity-40 disabled:shadow-none'

const ghostBtn =
  'inline-flex items-center h-10 px-4 text-sm font-medium text-ink-soft hover:text-ink hover:bg-canvas rounded-lg transition-colors'

const menuItem =
  'w-full flex items-center gap-2 px-3 py-2 text-sm rounded-lg transition-colors'

/** Proje monogramı için id'ye bağlı açık renk tonları */
const TINTS = [
  'bg-indigo-50 text-indigo-700 ring-indigo-100',
  'bg-emerald-50 text-emerald-700 ring-emerald-100',
  'bg-sky-50 text-sky-700 ring-sky-100',
  'bg-amber-50 text-amber-700 ring-amber-100',
  'bg-rose-50 text-rose-700 ring-rose-100',
  'bg-violet-50 text-violet-700 ring-violet-100',
]
const tint = (id: number) => TINTS[id % TINTS.length]

/** "RobotControl" → "RC", "test proje" → "TP" */
const initials = (name: string) => {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toLocaleUpperCase('tr') || '?'
}

export default function Projects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [username, setUsername] = useState('')
  const [userId, setUserId] = useState<number | null>(null)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [userMenu, setUserMenu] = useState(false)

  const [showCreate, setShowCreate] = useState(false)
  const [editProject, setEditProject] = useState<Project | null>(null)
  const [deleteProject, setDeleteProject] = useState<Project | null>(null)
  const [formName, setFormName] = useState('')
  const [formDesc, setFormDesc] = useState('')
  const [formMembers, setFormMembers] = useState<ProjectMember[]>([])
  const [formError, setFormError] = useState('')

  const searchRef = useRef<HTMLInputElement>(null)
  const logout = useAuthStore((s) => s.logout)
  const navigate = useNavigate()

  const load = async () => {
    try {
      const res = await projectsApi.list()
      setProjects(res.data)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    authApi.me().then((r) => { setUsername(r.data.username); setUserId(r.data.id) }).catch(() => {})
  }, [])

  // Açık menüleri dışarı tıklanınca kapat
  useEffect(() => {
    if (menuFor === null && !userMenu) return
    const close = () => { setMenuFor(null); setUserMenu(false) }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menuFor, userMenu])

  // "/" ile aramaya odaklan
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(t.tagName)) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr')
    if (!q) return projects
    return projects.filter((p) =>
      p.name.toLocaleLowerCase('tr').includes(q) ||
      p.description?.toLocaleLowerCase('tr').includes(q))
  }, [projects, query])

  const openCreate = () => {
    setFormName('')
    setFormDesc('')
    setFormError('')
    // Oluşturan kişi her zaman sahip; listede yalnızca bilgi olarak görünür
    setFormMembers(userId !== null ? [{ user_id: userId, username, role: 'OWNER' }] : [])
    setShowCreate(true)
  }

  const openEdit = (p: Project) => {
    setMenuFor(null)
    setEditProject(p)
    setFormName(p.name)
    setFormDesc(p.description)
    setFormError('')
    setFormMembers([])
    membersApi.list(p.id).then((r) => setFormMembers(r.data)).catch(() => {})
  }

  const handleCreate = async () => {
    if (!formName.trim()) return
    try {
      const res = await projectsApi.create(
        formName.trim(),
        formDesc.trim(),
        formMembers.filter((m) => m.user_id !== userId).map(({ user_id, role }) => ({ user_id, role })),
      )
      setShowCreate(false)
      navigate(`/projects/${res.data.id}`)
    } catch (err) {
      setFormError(apiErrorMessage(err))
    }
  }

  const handleEdit = async () => {
    if (!editProject || !formName.trim()) return
    try {
      await projectsApi.update(editProject.id, { name: formName.trim(), description: formDesc.trim() })
      setEditProject(null)
      load()
    } catch (err) {
      setFormError(apiErrorMessage(err))
    }
  }

  type MemberHandlers = Pick<Parameters<typeof MembersEditor>[0], 'onAdd' | 'onRoleChange' | 'onRemove'>

  /** Oluşturma: üyeler yerelde toplanır, proje ile birlikte gönderilir. */
  const localMembers: MemberHandlers = {
    onAdd: (u, role) => setFormMembers((ms) => [...ms, { user_id: u.id, username: u.username, role }]),
    onRoleChange: (id, role) => setFormMembers((ms) => ms.map((m) => (m.user_id === id ? { ...m, role } : m))),
    onRemove: (id) => setFormMembers((ms) => ms.filter((m) => m.user_id !== id)),
  }

  /** Düzenleme: her değişiklik anında kaydedilir. */
  const liveMembers = (pid: number): MemberHandlers => ({
    onAdd: async (u, role) => {
      const r = await membersApi.add(pid, u.id, role)
      setFormMembers((ms) => [...ms, r.data].sort((a, b) => a.username.localeCompare(b.username)))
    },
    onRoleChange: async (id, role: ProjectRole) => {
      const r = await membersApi.update(pid, id, role)
      setFormMembers((ms) => ms.map((m) => (m.user_id === id ? r.data : m)))
      // Kendi sahipliğini bıraktıysa artık düzenleyemez
      if (id === userId && role !== 'OWNER') { setEditProject(null); load() }
    },
    onRemove: async (id) => {
      await membersApi.remove(pid, id)
      setFormMembers((ms) => ms.filter((m) => m.user_id !== id))
    },
  })

  const handleDelete = async () => {
    if (!deleteProject) return
    await projectsApi.delete(deleteProject.id)
    setDeleteProject(null)
    load()
  }

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const projectForm = (
    onSubmit: () => void,
    submitLabel: string,
    onCancel: () => void,
    members: MemberHandlers,
    membersNote: string,
    lockSelf = false,
  ) => (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onSubmit() }}>
      <div className="space-y-2">
        <label className="block text-sm font-medium text-[#2a2e37]">Proje adı</label>
        <input
          autoFocus
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder="ör. RobotControl"
          className={inputClass}
        />
      </div>
      <div className="space-y-2">
        <label className="block text-sm font-medium text-[#2a2e37]">
          Açıklama <span className="text-ink-mute font-normal">(isteğe bağlı)</span>
        </label>
        <textarea
          rows={3}
          value={formDesc}
          onChange={(e) => setFormDesc(e.target.value)}
          placeholder="Bu projede hangi bileşenler haberleşiyor?"
          className={`${inputClass} resize-none`}
        />
      </div>
      <div className="pt-1">
        <MembersEditor members={formMembers} currentUserId={userId} lockSelf={lockSelf} {...members} />
        <p className="mt-2 text-xs text-ink-mute">{membersNote}</p>
      </div>
      {formError && <p className="text-sm text-rose-600">{formError}</p>}
      <div className="flex gap-2 justify-end pt-2">
        <button type="button" onClick={onCancel} className={ghostBtn}>İptal</button>
        <button type="submit" disabled={!formName.trim()} className={primaryBtn}>{submitLabel}</button>
      </div>
    </form>
  )

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Üst bant — giriş ekranındaki sol panelle aynı renk dili */}
      <section
        className="relative overflow-hidden text-white
                   bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_55%,#22406e_100%)]"
      >
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -top-32 right-[10%] w-[420px] h-[420px] rounded-full bg-mint/20 blur-[110px]" />
          <div className="absolute -bottom-40 -left-20 w-[420px] h-[420px] rounded-full bg-[#8b5cf6]/25 blur-[120px]" />
          <div
            className="absolute inset-0 opacity-40"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.14) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
              maskImage: 'linear-gradient(to bottom, black, transparent)',
              WebkitMaskImage: 'linear-gradient(to bottom, black, transparent)',
            }}
          />
        </div>

        <div className="relative max-w-6xl mx-auto px-6">
          {/* Üst çubuk */}
          <header className="h-16 flex items-center justify-between">
            <Logo size="md" to="/projects" showVersion />
            <div className="flex items-center gap-2">
            <Link
              to="/assistant"
              title="Claude Code, OpenCode, Cursor … için MCP kurulumu"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-sm text-white/90
                         bg-white/10 hover:bg-white/15 border border-white/15 transition-colors"
            >
              <Bot size={15} className="text-mint" />
              <span className="hidden sm:inline">Asistana bağla</span>
            </Link>
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setUserMenu((v) => !v); setMenuFor(null) }}
                className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15
                           border border-white/15 transition-colors"
              >
                <span className="w-7 h-7 rounded-full bg-mint text-mint-ink text-xs font-bold
                                 flex items-center justify-center uppercase">
                  {username.slice(0, 1) || '·'}
                </span>
                <span className="hidden sm:inline text-sm text-white/90">{username}</span>
                <ChevronDown size={14} className="text-white/60" />
              </button>
              {userMenu && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 mt-2 z-30 w-52 rounded-xl border border-edge bg-white p-1 text-ink
                             shadow-[0_20px_50px_-15px_rgba(30,27,75,0.35)]"
                >
                  <div className="px-3 py-2 text-xs text-ink-mute">
                    Oturum açık: <span className="font-medium text-ink">{username}</span>
                  </div>
                  <div className="h-px bg-edge my-1" />
                  <Link to="/assistant" className={`${menuItem} text-ink-soft hover:text-ink hover:bg-canvas`}>
                    <Bot size={14} /> Asistan bağlantısı
                  </Link>
                  <button onClick={handleLogout} className={`${menuItem} text-ink-soft hover:text-ink hover:bg-canvas`}>
                    <LogOut size={14} /> Çıkış yap
                  </button>
                </div>
              )}
            </div>
            </div>
          </header>

          {/* Başlık alanı */}
          <div className="pt-10 pb-12 flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div>
              <h1 className="text-[32px] font-semibold tracking-tight">Projeler</h1>
              <p className="mt-2 text-[15px] text-white/65">
                Bileşenleri, arayüzleri ve tipleri proje bazında yönet.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {projects.length > 0 && (
                <div className="relative">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-mute" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() }
                    }}
                    placeholder="Proje ara"
                    className="w-64 h-10 bg-white border border-transparent rounded-lg pl-9 pr-9 text-sm text-ink
                               placeholder-ink-mute focus:outline-none focus:ring-4 focus:ring-white/25 transition"
                  />
                  <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[10px] text-ink-mute
                                  border border-edge rounded px-1.5 py-0.5">/</kbd>
                </div>
              )}
              <button
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 h-10 rounded-lg px-4 text-sm font-semibold
                           bg-mint hover:brightness-105 text-mint-ink
                           shadow-[0_10px_24px_-12px_rgba(95,212,184,0.8)] transition"
              >
                <Plus size={16} /> Yeni proje
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* İçerik */}
      <main className="relative max-w-6xl mx-auto px-6 pt-8 pb-24">
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[200px] rounded-2xl bg-white border border-edge animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl bg-white border border-edge py-20 px-6 flex flex-col items-center text-center
                          shadow-[0_20px_50px_-30px_rgba(30,27,75,0.35)]">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 ring-1 ring-indigo-100 text-brand flex items-center justify-center">
              <Boxes size={24} />
            </div>
            <p className="mt-5 text-lg font-semibold">İlk projeni oluştur</p>
            <p className="mt-1.5 text-sm leading-6 text-ink-soft max-w-sm">
              Bir proje; haberleşen bileşenleri, aralarındaki arayüzleri ve ortak veri tiplerini bir arada tutar.
            </p>
            <button onClick={openCreate} className={`${primaryBtn} mt-7`}>
              <Plus size={16} /> Proje oluştur
            </button>
          </div>
        ) : (
          <>
            <div className="mb-4 h-8 flex items-center text-sm font-medium text-ink-soft">
              {query
                ? `${filtered.length} / ${projects.length} proje gösteriliyor`
                : `${projects.length} proje`}
            </div>

            {filtered.length === 0 ? (
              <div className="rounded-2xl bg-white border border-edge py-16 text-center text-sm text-ink-soft">
                <span className="font-medium text-ink">"{query}"</span> ile eşleşen proje bulunamadı.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filtered.map((p) => (
                  <div
                    key={p.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    onKeyDown={(e) => e.key === 'Enter' && navigate(`/projects/${p.id}`)}
                    className="group relative flex flex-col rounded-2xl border border-edge bg-white p-5
                               cursor-pointer transition duration-200
                               shadow-[0_12px_32px_-24px_rgba(30,27,75,0.35)]
                               hover:-translate-y-0.5 hover:border-brand-focus/30
                               hover:shadow-[0_24px_48px_-24px_rgba(46,42,120,0.45)]
                               focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-focus/20"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className={`w-11 h-11 rounded-xl ring-1 text-sm font-bold tracking-wide
                                       flex items-center justify-center ${tint(p.id)}`}>
                        {initials(p.name)}
                      </div>
                      {isOwner(p.my_role) ? <button
                        onClick={(e) => { e.stopPropagation(); setUserMenu(false); setMenuFor(menuFor === p.id ? null : p.id) }}
                        className={`p-1.5 rounded-md text-ink-mute hover:text-ink hover:bg-canvas transition
                          ${menuFor === p.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`}
                        title="Seçenekler"
                      >
                        <MoreHorizontal size={18} />
                      </button> : (
                        <span className="mt-0.5 px-2 py-0.5 rounded-full bg-canvas border border-edge
                                         text-[11px] font-medium text-ink-soft">
                          {ROLE_LABEL[p.my_role]}
                        </span>
                      )}
                    </div>

                    <div className="mt-4 min-w-0">
                      <h3 className="text-base font-semibold truncate">{p.name}</h3>
                      <p className="mt-1 min-h-[40px] text-sm leading-5 text-ink-soft line-clamp-2">
                        {p.description || <span className="text-ink-mute">Açıklama eklenmemiş</span>}
                      </p>
                    </div>

                    <div className="h-4 flex-none" />
                    <div className="mt-auto pt-3 border-t border-edge flex items-center justify-between text-[13px]">
                      <span className="text-ink-mute">Projeyi aç</span>
                      <ArrowRight
                        size={15}
                        className="text-ink-mute transition group-hover:text-brand group-hover:translate-x-0.5"
                      />
                    </div>

                    {menuFor === p.id && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-4 top-14 z-10 w-40 rounded-xl border border-edge bg-white p-1
                                   shadow-[0_20px_50px_-15px_rgba(30,27,75,0.35)]"
                      >
                        <button onClick={() => openEdit(p)} className={`${menuItem} text-ink-soft hover:text-ink hover:bg-canvas`}>
                          <Pencil size={14} /> Düzenle
                        </button>
                        <button
                          onClick={() => { setMenuFor(null); setDeleteProject(p) }}
                          className={`${menuItem} text-rose-600 hover:bg-rose-50`}
                        >
                          <Trash2 size={14} /> Sil
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {!query && (
                  <button
                    onClick={openCreate}
                    className="min-h-[200px] rounded-2xl border-2 border-dashed border-edge bg-white/50 text-ink-mute
                               flex flex-col items-center justify-center gap-2 transition
                               hover:border-brand-focus/40 hover:text-brand hover:bg-white"
                  >
                    <span className="w-10 h-10 rounded-full bg-canvas flex items-center justify-center">
                      <Plus size={18} />
                    </span>
                    <span className="text-sm font-medium">Yeni proje</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </main>

      <Modal tone="light" size="lg" open={showCreate} onClose={() => setShowCreate(false)} title="Yeni proje">
        {projectForm(handleCreate, 'Oluştur', () => setShowCreate(false), localMembers,
          'Üyeler proje oluşturulunca eklenir.', true)}
      </Modal>

      <Modal tone="light" size="lg" open={!!editProject} onClose={() => setEditProject(null)} title="Projeyi düzenle">
        {editProject && projectForm(handleEdit, 'Kaydet', () => setEditProject(null), liveMembers(editProject.id),
          'Üye değişiklikleri anında kaydedilir.')}
      </Modal>

      <Modal tone="light" open={!!deleteProject} onClose={() => setDeleteProject(null)} title="Projeyi sil">
        <p className="text-sm leading-6 text-ink-soft">
          <span className="font-medium text-ink">{deleteProject?.name}</span> projesi ve içindeki tüm
          bileşen, arayüz ve tipler kalıcı olarak silinecek. Bu işlem geri alınamaz.
        </p>
        <div className="flex gap-2 justify-end pt-6">
          <button onClick={() => setDeleteProject(null)} className={ghostBtn}>İptal</button>
          <button
            onClick={handleDelete}
            className="h-10 px-4 text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition-colors"
          >
            Sil
          </button>
        </div>
      </Modal>
    </div>
  )
}
