import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Boxes, ChevronDown, LogOut, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { authApi, projectsApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import type { Project } from '../api/types'
import Modal from '../components/ui/Modal'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full bg-night border border-night-edge rounded-lg px-3.5 py-2.5 text-sm text-fg ' +
  'placeholder-fg-mute focus:outline-none focus:border-accent/60 focus:ring-4 focus:ring-accent/10 transition'

const primaryBtn =
  'inline-flex items-center justify-center gap-1.5 h-10 rounded-lg px-4 text-sm font-semibold ' +
  'bg-accent hover:bg-accent-hover text-accent-ink transition disabled:opacity-40'

const ghostBtn =
  'inline-flex items-center h-10 px-4 text-sm text-fg-soft hover:text-fg hover:bg-white/5 rounded-lg transition-colors'

/** Proje monogramı için id'ye bağlı sakin renk tonları */
const TINTS = [
  'bg-[#5fd4b8]/10 text-[#7de0c8] ring-[#5fd4b8]/20',
  'bg-[#7c8cff]/10 text-[#a3aeff] ring-[#7c8cff]/20',
  'bg-[#f0b86e]/10 text-[#f3c78c] ring-[#f0b86e]/20',
  'bg-[#e88aa8]/10 text-[#efa6bd] ring-[#e88aa8]/20',
  'bg-[#6cb6f0]/10 text-[#94caf4] ring-[#6cb6f0]/20',
  'bg-[#b59cf0]/10 text-[#c9b6f5] ring-[#b59cf0]/20',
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
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [userMenu, setUserMenu] = useState(false)

  const [showCreate, setShowCreate] = useState(false)
  const [editProject, setEditProject] = useState<Project | null>(null)
  const [deleteProject, setDeleteProject] = useState<Project | null>(null)
  const [formName, setFormName] = useState('')
  const [formDesc, setFormDesc] = useState('')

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
    authApi.me().then((r) => setUsername(r.data.username)).catch(() => {})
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
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onSubmit() }}>
      <div className="space-y-2">
        <label className="block text-[13px] font-medium text-fg-soft">Proje adı</label>
        <input
          autoFocus
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder="ör. RobotControl"
          className={inputClass}
        />
      </div>
      <div className="space-y-2">
        <label className="block text-[13px] font-medium text-fg-soft">
          Açıklama <span className="text-fg-mute font-normal">(isteğe bağlı)</span>
        </label>
        <textarea
          rows={3}
          value={formDesc}
          onChange={(e) => setFormDesc(e.target.value)}
          placeholder="Bu projede hangi bileşenler haberleşiyor?"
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
    <div className="relative min-h-screen bg-night text-fg">
      {/* Üstte çok hafif vurgu parıltısı */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px]
                   bg-[radial-gradient(50%_80%_at_50%_0%,rgba(95,212,184,0.07),transparent)]"
      />

      {/* Üst çubuk */}
      <header className="sticky top-0 z-20 border-b border-night-edge bg-night/80 backdrop-blur-lg">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <Logo />
          <div className="relative">
            <button
              onClick={(e) => { e.stopPropagation(); setUserMenu((v) => !v); setMenuFor(null) }}
              className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-full hover:bg-white/5 transition-colors"
            >
              <span className="w-7 h-7 rounded-full bg-night-raised ring-1 ring-night-strong text-fg-soft
                               text-xs font-semibold flex items-center justify-center uppercase">
                {username.slice(0, 1) || '·'}
              </span>
              <span className="hidden sm:inline text-sm text-fg-soft">{username}</span>
              <ChevronDown size={14} className="text-fg-mute" />
            </button>
            {userMenu && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 mt-2 w-48 rounded-xl border border-night-edge bg-night-raised p-1
                           shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)]"
              >
                <div className="px-3 py-2 text-xs text-fg-mute">
                  Oturum: <span className="text-fg-soft">{username}</span>
                </div>
                <div className="h-px bg-night-edge my-1" />
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-fg-soft hover:text-fg rounded-lg hover:bg-white/5"
                >
                  <LogOut size={14} /> Çıkış yap
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="relative max-w-6xl mx-auto px-6 pt-14 pb-24">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6 mb-10">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Projeler</h1>
            <p className="mt-2 text-sm text-fg-soft">
              {loading
                ? 'Yükleniyor…'
                : projects.length === 0
                  ? 'Bileşenleri, arayüzleri ve tipleri proje bazında yönet.'
                  : `${projects.length} proje · bileşenleri, arayüzleri ve tipleri proje bazında yönet.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {projects.length > 0 && (
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-mute" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() }
                  }}
                  placeholder="Proje ara"
                  className="w-60 h-10 bg-night-panel border border-night-edge rounded-lg pl-9 pr-9 text-sm
                             placeholder-fg-mute focus:outline-none focus:border-accent/60
                             focus:ring-4 focus:ring-accent/10 transition"
                />
                <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[10px] text-fg-mute
                                border border-night-edge rounded px-1.5 py-0.5">/</kbd>
              </div>
            )}
            <button onClick={openCreate} className={primaryBtn}>
              <Plus size={16} /> Yeni proje
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-40 rounded-xl bg-night-panel border border-night-edge animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-night-strong py-20 px-6 flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-xl bg-accent/10 ring-1 ring-accent/20 text-accent flex items-center justify-center">
              <Boxes size={22} />
            </div>
            <p className="mt-5 text-base font-semibold">İlk projeni oluştur</p>
            <p className="mt-1.5 text-sm text-fg-soft max-w-sm">
              Bir proje; haberleşen bileşenleri, aralarındaki arayüzleri ve ortak veri tiplerini bir arada tutar.
            </p>
            <button onClick={openCreate} className={`${primaryBtn} mt-7`}>
              <Plus size={16} /> Proje oluştur
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-20 text-center text-sm text-fg-soft">
            <span className="text-fg">"{query}"</span> ile eşleşen proje bulunamadı.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <div
                key={p.id}
                role="link"
                tabIndex={0}
                onClick={() => navigate(`/projects/${p.id}`)}
                onKeyDown={(e) => e.key === 'Enter' && navigate(`/projects/${p.id}`)}
                className="group relative h-40 flex flex-col rounded-xl border border-night-edge bg-night-panel p-5
                           cursor-pointer transition duration-200
                           hover:border-night-strong hover:bg-[#161b23]
                           focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                {/* Hover'da üst kenarda ince vurgu çizgisi */}
                <span
                  aria-hidden
                  className="absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent
                             opacity-0 group-hover:opacity-100 transition-opacity"
                />

                <div className="flex items-start justify-between gap-2">
                  <div className={`w-10 h-10 rounded-lg ring-1 font-mono text-sm font-medium
                                   flex items-center justify-center ${tint(p.id)}`}>
                    {initials(p.name)}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); setUserMenu(false); setMenuFor(menuFor === p.id ? null : p.id) }}
                    className={`p-1.5 rounded-md text-fg-mute hover:text-fg hover:bg-white/5 transition
                      ${menuFor === p.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`}
                    title="Seçenekler"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>

                <div className="mt-auto min-w-0 pr-6">
                  <h3 className="text-[15px] font-semibold truncate">{p.name}</h3>
                  <p className="mt-1 text-[13px] leading-5 text-fg-soft line-clamp-2">
                    {p.description || <span className="text-fg-mute">Açıklama eklenmemiş</span>}
                  </p>
                </div>

                <ArrowRight
                  size={15}
                  className="absolute right-5 bottom-5 text-accent opacity-0 -translate-x-1 transition
                             group-hover:opacity-100 group-hover:translate-x-0"
                />

                {menuFor === p.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-4 top-12 z-10 w-40 rounded-xl border border-night-edge bg-night-raised p-1
                               shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)]"
                  >
                    <button
                      onClick={() => openEdit(p)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-fg-soft hover:text-fg rounded-lg hover:bg-white/5"
                    >
                      <Pencil size={14} /> Düzenle
                    </button>
                    <button
                      onClick={() => { setMenuFor(null); setDeleteProject(p) }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-rose-300 rounded-lg hover:bg-rose-500/10"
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
                className="h-40 rounded-xl border border-dashed border-night-strong text-fg-mute
                           flex flex-col items-center justify-center gap-2 transition
                           hover:border-accent/40 hover:text-accent hover:bg-accent/[0.03]"
              >
                <Plus size={18} />
                <span className="text-sm font-medium">Yeni proje</span>
              </button>
            )}
          </div>
        )}
      </main>

      <Modal tone="night" open={showCreate} onClose={() => setShowCreate(false)} title="Yeni proje">
        {projectForm(handleCreate, 'Oluştur', () => setShowCreate(false))}
      </Modal>

      <Modal tone="night" open={!!editProject} onClose={() => setEditProject(null)} title="Projeyi düzenle">
        {projectForm(handleEdit, 'Kaydet', () => setEditProject(null))}
      </Modal>

      <Modal tone="night" open={!!deleteProject} onClose={() => setDeleteProject(null)} title="Projeyi sil">
        <p className="text-sm leading-6 text-fg-soft">
          <span className="font-medium text-fg">{deleteProject?.name}</span> projesi ve içindeki tüm
          bileşen, arayüz ve tipler kalıcı olarak silinecek. Bu işlem geri alınamaz.
        </p>
        <div className="flex gap-2 justify-end pt-6">
          <button onClick={() => setDeleteProject(null)} className={ghostBtn}>İptal</button>
          <button
            onClick={handleDelete}
            className="h-10 px-4 text-sm font-semibold bg-rose-500/90 hover:bg-rose-500 text-white rounded-lg transition-colors"
          >
            Sil
          </button>
        </div>
      </Modal>
    </div>
  )
}
