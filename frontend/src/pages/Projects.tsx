import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, FolderPlus, LogOut, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { authApi, projectsApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import type { Project } from '../api/types'
import Modal from '../components/ui/Modal'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full bg-white border border-line rounded-xl px-3.5 py-2.5 text-sm text-ink ' +
  'placeholder-ink-mute focus:outline-none focus:border-brand/60 focus:ring-4 focus:ring-brand/10 transition'

const primaryBtn =
  'inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium text-white ' +
  'bg-gradient-to-b from-brand to-brand-hover shadow-[0_6px_16px_-6px_rgba(80,70,229,0.6)] ' +
  'hover:brightness-110 transition disabled:opacity-40 disabled:shadow-none'

const ghostBtn =
  'px-4 py-2.5 text-sm text-ink-soft hover:text-ink hover:bg-paper rounded-xl transition-colors'

/** Proje kartı rozeti için id'ye bağlı sabit renk */
const BADGE_COLORS = [
  'from-indigo-400 to-indigo-600',
  'from-sky-400 to-sky-600',
  'from-emerald-400 to-emerald-600',
  'from-amber-400 to-orange-500',
  'from-rose-400 to-rose-600',
  'from-violet-400 to-fuchsia-500',
]
const badgeColor = (id: number) => BADGE_COLORS[id % BADGE_COLORS.length]

export default function Projects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [username, setUsername] = useState('')
  const [menuFor, setMenuFor] = useState<number | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [editProject, setEditProject] = useState<Project | null>(null)
  const [deleteProject, setDeleteProject] = useState<Project | null>(null)
  const [formName, setFormName] = useState('')
  const [formDesc, setFormDesc] = useState('')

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
    authApi.me().then((r) => setUsername(r.data.username)).catch(() => {})
  }, [])

  // Açık kart menüsünü dışarı tıklanınca kapat
  useEffect(() => {
    if (menuFor === null) return
    const close = () => setMenuFor(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menuFor])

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
    setShowCreate(true)
  }

  const openEdit = (p: Project) => {
    setMenuFor(null)
    setEditProject(p)
    setFormName(p.name)
    setFormDesc(p.description)
  }

  const handleCreate = async () => {
    if (!formName.trim()) return
    const res = await projectsApi.create(formName.trim(), formDesc.trim())
    setShowCreate(false)
    navigate(`/projects/${res.data.id}`)
  }

  const handleEdit = async () => {
    if (!editProject || !formName.trim()) return
    await projectsApi.update(editProject.id, { name: formName.trim(), description: formDesc.trim() })
    setEditProject(null)
    load()
  }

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

  const projectForm = (onSubmit: () => void, submitLabel: string, onCancel: () => void) => (
    <form
      className="space-y-4"
      onSubmit={(e) => { e.preventDefault(); onSubmit() }}
    >
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-ink-soft">Proje adı</label>
        <input
          autoFocus
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder="ör. RobotControl"
          className={inputClass}
        />
      </div>
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-ink-soft">
          Açıklama <span className="text-ink-mute font-normal">(isteğe bağlı)</span>
        </label>
        <textarea
          rows={3}
          value={formDesc}
          onChange={(e) => setFormDesc(e.target.value)}
          className={`${inputClass} resize-none`}
        />
      </div>
      <div className="flex gap-2 justify-end pt-2">
        <button type="button" onClick={onCancel} className={ghostBtn}>İptal</button>
        <button type="submit" disabled={!formName.trim()} className={primaryBtn}>{submitLabel}</button>
      </div>
    </form>
  )

  return (
    <div className="relative min-h-screen bg-paper text-ink">
      {/* Üstte hafif marka rengi parıltısı */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-80
                   bg-[radial-gradient(60%_100%_at_50%_0%,rgba(80,70,229,0.10),transparent)]"
      />

      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-line/70 bg-paper/75 backdrop-blur-lg">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-1">
            {username && (
              <div className="flex items-center gap-2.5 pl-1 pr-3 py-1 rounded-full bg-white border border-line text-sm">
                <span className="w-7 h-7 rounded-full bg-gradient-to-br from-brand to-fuchsia-500 text-white
                                 text-xs font-semibold flex items-center justify-center uppercase">
                  {username.slice(0, 1)}
                </span>
                <span className="hidden sm:inline text-ink-soft">{username}</span>
              </div>
            )}
            <button
              onClick={handleLogout}
              title="Çıkış yap"
              className="ml-1 p-2.5 text-ink-mute hover:text-ink hover:bg-white rounded-full transition-colors"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="relative max-w-6xl mx-auto px-6 pt-14 pb-20">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6 mb-10">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-brand">Çalışma alanı</p>
            <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight">
              Projeler
              {!loading && projects.length > 0 && (
                <span className="ml-3 align-middle text-sm font-sans font-medium text-ink-mute
                                 bg-white border border-line rounded-full px-2.5 py-0.5">
                  {projects.length}
                </span>
              )}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {projects.length > 0 && (
              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-mute" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Proje ara"
                  className="w-56 bg-white border border-line rounded-xl pl-10 pr-3 py-2.5 text-sm
                             placeholder-ink-mute focus:outline-none focus:border-brand/60
                             focus:ring-4 focus:ring-brand/10 transition"
                />
              </div>
            )}
            <button onClick={openCreate} className={primaryBtn}>
              <Plus size={16} /> Yeni proje
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-44 rounded-2xl bg-white/70 border border-line animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-3xl border border-line bg-white/70 py-20 flex flex-col items-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-brand-soft text-brand flex items-center justify-center">
              <FolderPlus size={24} />
            </div>
            <p className="mt-5 font-display text-lg font-semibold">Henüz proje yok</p>
            <p className="mt-1 text-sm text-ink-soft max-w-xs">
              Bileşenlerinizi ve aralarındaki arayüzleri tanımlamak için ilk projenizi oluşturun.
            </p>
            <button onClick={openCreate} className={`${primaryBtn} mt-6`}>
              <Plus size={16} /> Proje oluştur
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-sm text-ink-soft">"{query}" ile eşleşen proje yok.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((p) => (
              <div
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="group relative h-44 flex flex-col rounded-2xl border border-line bg-white p-5
                           cursor-pointer transition duration-200
                           hover:-translate-y-0.5 hover:border-brand/30
                           hover:shadow-[0_18px_40px_-20px_rgba(80,70,229,0.35)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${badgeColor(p.id)}
                                   text-white font-display text-lg font-semibold uppercase
                                   flex items-center justify-center shadow-sm`}>
                    {p.name.slice(0, 1)}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === p.id ? null : p.id) }}
                    className={`p-1.5 rounded-lg text-ink-mute hover:text-ink hover:bg-paper transition
                      ${menuFor === p.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                    title="Seçenekler"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>

                <div className="mt-auto min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-display text-[17px] font-semibold truncate">{p.name}</h3>
                    <ArrowUpRight
                      size={15}
                      className="flex-shrink-0 text-brand opacity-0 -translate-x-1 translate-y-1 transition
                                 group-hover:opacity-100 group-hover:translate-x-0 group-hover:translate-y-0"
                    />
                  </div>
                  <p className="text-sm text-ink-soft line-clamp-2 mt-1">
                    {p.description || <span className="text-ink-mute">Açıklama yok</span>}
                  </p>
                </div>

                {menuFor === p.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-4 top-12 z-10 w-40 rounded-xl border border-line bg-white p-1
                               shadow-[0_16px_40px_-12px_rgba(0,0,0,0.18)]"
                  >
                    <button
                      onClick={() => openEdit(p)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-ink rounded-lg hover:bg-paper"
                    >
                      <Pencil size={14} /> Düzenle
                    </button>
                    <button
                      onClick={() => { setMenuFor(null); setDeleteProject(p) }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-rose-600 rounded-lg hover:bg-rose-50"
                    >
                      <Trash2 size={14} /> Sil
                    </button>
                  </div>
                )}
              </div>
            ))}

            {/* Yeni proje kısayol kartı */}
            {!query && (
              <button
                onClick={openCreate}
                className="h-44 rounded-2xl border border-dashed border-line text-ink-mute
                           flex flex-col items-center justify-center gap-2 transition
                           hover:border-brand/40 hover:text-brand hover:bg-white/60"
              >
                <Plus size={20} />
                <span className="text-sm font-medium">Yeni proje</span>
              </button>
            )}
          </div>
        )}
      </main>

      <Modal tone="light" open={showCreate} onClose={() => setShowCreate(false)} title="Yeni proje">
        {projectForm(handleCreate, 'Oluştur', () => setShowCreate(false))}
      </Modal>

      <Modal tone="light" open={!!editProject} onClose={() => setEditProject(null)} title="Projeyi düzenle">
        {projectForm(handleEdit, 'Kaydet', () => setEditProject(null))}
      </Modal>

      <Modal tone="light" open={!!deleteProject} onClose={() => setDeleteProject(null)} title="Projeyi sil">
        <p className="text-sm text-ink-soft">
          <span className="font-medium text-ink">{deleteProject?.name}</span> projesi ve içindeki tüm
          bileşen, arayüz ve tipler kalıcı olarak silinecek.
        </p>
        <div className="flex gap-2 justify-end pt-6">
          <button onClick={() => setDeleteProject(null)} className={ghostBtn}>İptal</button>
          <button
            onClick={handleDelete}
            className="px-4 py-2.5 text-sm font-medium bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors"
          >
            Sil
          </button>
        </div>
      </Modal>
    </div>
  )
}
