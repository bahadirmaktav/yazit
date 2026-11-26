import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { authApi } from '../api/client'
import { useAuthStore } from '../store/authStore'

export default function Login() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const setToken = useAuthStore((s) => s.setToken)
  const navigate = useNavigate()

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await authApi.login(username, password)
      setToken(res.data.access_token)
      navigate('/projects')
    } catch {
      setError('Kullanıcı adı veya parola hatalı.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold text-white">IDL Studio</h1>
          <p className="mt-2 text-slate-400">Hesabınıza giriş yapın</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-surface-raised border border-surface-border rounded-xl p-8 space-y-5"
        >
          {error && (
            <div className="text-sm text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-4 py-3">
              {error}
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-sm text-slate-400">Kullanıcı Adı</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
              className="w-full bg-surface border border-surface-border rounded-lg px-4 py-2.5
                         text-white placeholder-slate-500 focus:outline-none focus:border-primary
                         transition-colors"
              placeholder="kullanıcı adı"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-sm text-slate-400">Parola</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-surface border border-surface-border rounded-lg px-4 py-2.5
                         text-white placeholder-slate-500 focus:outline-none focus:border-primary
                         transition-colors"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-primary hover:bg-primary-hover disabled:opacity-50
                       text-white font-medium rounded-lg py-2.5 transition-colors"
          >
            {loading ? 'Giriş yapılıyor...' : 'Giriş Yap'}
          </button>
        </form>
      </div>
    </div>
  )
}
