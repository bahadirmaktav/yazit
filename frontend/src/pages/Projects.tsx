import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, LogOut, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { authApi, projectsApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import type { Project } from '../api/types'
import Modal from '../components/ui/Modal'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full bg-white border border-zinc-200 rounded-lg px-3.5 py-2.5 text-sm text-zinc-900 ' +
  'placeholder-zinc-400 focus:outline-none focus:border-zinc-900 focus:ring-4 focus:ring-zinc-900/5 transition'

const primaryBtn =
  'inline-flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium ' +
  'px-3.5 py-2 rounded-lg transition-colors disabled:opacity-40'

const ghostBtn =
  'px-3.5 py-2 text-sm text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors'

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
        <label className="block text-xs font-medium text-zinc-600">Proje adı</label>
        <input
          autoFocus
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder="ör. RobotControl"
          className={inputClass}
        />
      </div>
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-zinc-600">
          Açıklama <span className="text-zinc-400 font-normal">(isteğe bağlı)</span>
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
    <div className="min-h-screen bg-white text-zinc-900">
      {/* Header */}
      <header className="border-b border-zinc-100">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-4">
            {username && (
              <div className="flex items-center gap-2 text-sm text-zinc-600">
                <span className="w-7 h-7 rounded-full bg-zinc-100 text-zinc-700 text-xs font-medium
                                 flex items-center justify-center uppercase">
                  {username.slice(0, 1)}
                </span>
                <span className="hidden sm:inline">{username}</span>
              </div>
            )}
            <button
              onClick={handleLogout}
              title="Çıkış yap"
              className="p-2 text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-12">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Projeler</h1>
            <p className="mt-1 text-sm text-zinc-500">
              {loading ? ' ' : `${projects.length} proje`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {projects.length > 0 && (
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ara"
                  className="w-48 bg-zinc-50 border border-transparent rounded-lg pl-9 pr-3 py-2 text-sm
                             placeholder-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-200 transition"
                />
              </div>
            )}
            <button onClick={openCreate} className={primaryBtn}>
              <Plus size={15} /> Yeni proje
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-32 rounded-xl bg-zinc-50 animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="border border-dashed border-zinc-200 rounded-2xl py-20 flex flex-col items-center text-center">
            <p className="text-sm font-medium">Henüz proje yok</p>
            <p className="mt-1 text-sm text-zinc-500 max-w-xs">
              Bileşenlerinizi ve aralarındaki arayüzleri tanımlamak için ilk projenizi oluşturun.
            </p>
            <button onClick={openCreate} className={`${primaryBtn} mt-6`}>
              <Plus size={15} /> Proje oluştur
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-500">"{query}" ile eşleşen proje yok.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <div
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="group relative h-36 flex flex-col rounded-xl border border-zinc-200 bg-white p-5
                           cursor-pointer transition hover:border-zinc-300 hover:shadow-[0_8px_30px_-12px_rgba(0,0,0,0.12)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-lg bg-zinc-100 text-zinc-700 text-sm font-semibold
                                  flex items-center justify-center uppercase">
                    {p.name.slice(0, 1)}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === p.id ? null : p.id) }}
                    className={`p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition
                      ${menuFor === p.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                    title="Seçenekler"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>

                <div className="mt-auto min-w-0">
                  <div className="flex items-center gap-1">
                    <h3 className="font-medium truncate">{p.name}</h3>
                    <ArrowUpRight
                      size={14}
                      className="flex-shrink-0 text-zinc-400 opacity-0 -translate-x-1 transition
                                 group-hover:opacity-100 group-hover:translate-x-0"
                    />
                  </div>
                  <p className="text-sm text-zinc-500 truncate mt-0.5">
                    {p.description || 'Açıklama yok'}
                  </p>
                </div>

                {menuFor === p.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-4 top-12 z-10 w-40 rounded-lg border border-zinc-200 bg-white py-1
                               shadow-[0_10px_30px_-10px_rgba(0,0,0,0.2)]"
                  >
                    <button
                      onClick={() => openEdit(p)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-50"
                    >
                      <Pencil size={14} /> Düzenle
                    </button>
                    <button
                      onClick={() => { setMenuFor(null); setDeleteProject(p) }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                    >
                      <Trash2 size={14} /> Sil
                    </button>
                  </div>
                )}
              </div>
            ))}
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
        <p className="text-sm text-zinc-600">
          <span className="font-medium text-zinc-900">{deleteProject?.name}</span> projesi ve içindeki tüm
          bileşen, arayüz ve tipler kalıcı olarak silinecek.
        </p>
        <div className="flex gap-2 justify-end pt-6">
          <button onClick={() => setDeleteProject(null)} className={ghostBtn}>İptal</button>
          <button
            onClick={handleDelete}
            className="px-3.5 py-2 text-sm font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors"
          >
            Sil
          </button>
        </div>
      </Modal>
    </div>
  )
}
