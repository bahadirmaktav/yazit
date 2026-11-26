import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { authApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full bg-white border border-zinc-200 rounded-lg px-3.5 py-2.5 text-sm text-zinc-900 ' +
  'placeholder-zinc-400 focus:outline-none focus:border-zinc-900 focus:ring-4 focus:ring-zinc-900/5 ' +
  'transition'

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
    <div className="min-h-screen flex flex-col bg-white text-zinc-900">
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="w-full max-w-[360px]">
          <div className="mb-10 flex flex-col items-center text-center">
            <Logo size="lg" />
            <p className="mt-6 text-sm text-zinc-500">
              Arayüzleri tanımla, C++ kodunu üret, test et.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="username" className="block text-xs font-medium text-zinc-600">
                Kullanıcı adı
              </label>
              <input
                id="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
                autoComplete="username"
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="password" className="block text-xs font-medium text-zinc-600">
                Parola
              </label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className={inputClass}
              />
            </div>

            {error && (
              <p className="text-sm text-red-600" role="alert">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="group w-full flex items-center justify-center gap-2 bg-zinc-900 hover:bg-zinc-800
                         disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2.5 mt-2 transition-colors"
            >
              {loading ? 'Giriş yapılıyor…' : (
                <>
                  Giriş yap
                  <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>
        </div>
      </main>

      <footer className="py-6 text-center text-xs text-zinc-400">
        YAZIT · Arayüz tanımlama ve kod üretim aracı
      </footer>
    </div>
  )
}
