import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderOpen, Plus, LogOut, Pencil, Trash2 } from 'lucide-react'
import { projectsApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import type { Project } from '../api/types'
import Modal from '../components/ui/Modal'

export default function Projects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [editProject, setEditProject] = useState<Project | null>(null)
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

  useEffect(() => { load() }, [])

  const openCreate = () => {
    setFormName('')
    setFormDesc('')
    setShowCreate(true)
  }

  const openEdit = (p: Project, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditProject(p)
    setFormName(p.name)
    setFormDesc(p.description)
  }

  const handleCreate = async () => {
    if (!formName.trim()) return
    await projectsApi.create(formName.trim(), formDesc.trim())
    setShowCreate(false)
    load()
  }

  const handleEdit = async () => {
    if (!editProject || !formName.trim()) return
    await projectsApi.update(editProject.id, { name: formName.trim(), description: formDesc.trim() })
    setEditProject(null)
    load()
  }

  const handleDelete = async (p: Project, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm(`"${p.name}" projesini silmek istiyor musunuz?`)) return
    await projectsApi.delete(p.id)
    load()
  }

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  return (
    <div className="min-h-screen bg-surface">
      {/* Header */}
      <header className="border-b border-surface-border px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-white">IDL Studio</h1>
        <button
          onClick={handleLogout}
          className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm"
        >
          <LogOut size={16} /> Çıkış
        </button>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-semibold text-white">Projeler</h2>
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white
                       text-sm font-medium px-4 py-2 rounded-lg transition-colors"
          >
            <Plus size={16} /> Yeni Proje
          </button>
        </div>

        {loading ? (
          <p className="text-slate-400">Yükleniyor...</p>
        ) : projects.length === 0 ? (
          <div className="text-center py-20 text-slate-500">
            <FolderOpen size={48} className="mx-auto mb-4 opacity-40" />
            <p>Henüz proje yok. İlk projenizi oluşturun.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => (
              <div
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="bg-surface-raised border border-surface-border rounded-xl p-5
                           hover:border-primary cursor-pointer transition-colors group"
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-white truncate">{p.name}</h3>
                    {p.description && (
                      <p className="text-sm text-slate-400 mt-1 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={(e) => openEdit(p, e)}
                      className="p-1.5 text-slate-400 hover:text-white hover:bg-surface-border rounded-lg transition-colors"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={(e) => handleDelete(p, e)}
                      className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-900/20 rounded-lg transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Create Modal */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Yeni Proje">
        <div className="space-y-4">
          <input
            autoFocus
            placeholder="Proje adı"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary"
          />
          <input
            placeholder="Açıklama (isteğe bağlı)"
            value={formDesc}
            onChange={(e) => setFormDesc(e.target.value)}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary"
          />
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-sm text-slate-400 hover:text-white transition-colors"
            >
              İptal
            </button>
            <button
              onClick={handleCreate}
              className="px-4 py-2 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg transition-colors"
            >
              Oluştur
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit Modal */}
      <Modal open={!!editProject} onClose={() => setEditProject(null)} title="Projeyi Düzenle">
        <div className="space-y-4">
          <input
            autoFocus
            placeholder="Proje adı"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleEdit()}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary"
          />
          <input
            placeholder="Açıklama"
            value={formDesc}
            onChange={(e) => setFormDesc(e.target.value)}
            className="w-full bg-surface border border-surface-border rounded-lg px-3 py-2
                       text-white placeholder-slate-500 focus:outline-none focus:border-primary"
          />
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setEditProject(null)}
              className="px-4 py-2 text-sm text-slate-400 hover:text-white transition-colors"
            >
              İptal
            </button>
            <button
              onClick={handleEdit}
              className="px-4 py-2 text-sm bg-primary hover:bg-primary-hover text-white rounded-lg transition-colors"
            >
              Kaydet
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
