import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Loader2 } from 'lucide-react'
import { authApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full bg-white/80 border border-line rounded-xl px-4 py-3 text-sm text-ink ' +
  'placeholder-ink-mute focus:outline-none focus:bg-white focus:border-brand/60 ' +
  'focus:ring-4 focus:ring-brand/10 transition'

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
    <div className="relative min-h-screen overflow-hidden bg-paper text-ink flex flex-col">
      {/* Arka plan: yumuşak renk lekeleri + ince nokta deseni */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 -left-32 w-[520px] h-[520px] rounded-full bg-brand/20 blur-[120px]" />
        <div className="absolute -bottom-48 -right-24 w-[560px] h-[560px] rounded-full bg-sky-300/25 blur-[130px]" />
        <div className="absolute top-1/3 right-1/4 w-[280px] h-[280px] rounded-full bg-fuchsia-300/15 blur-[100px]" />
        <div
          className="absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage: 'radial-gradient(rgba(29,29,31,0.18) 1px, transparent 1px)',
            backgroundSize: '22px 22px',
            maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
          }}
        />
      </div>

      <main className="relative flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-[400px]">
          <div className="mb-10 text-center">
            <Logo size="xl" />
            <p className="mt-4 text-[15px] text-ink-soft">
              Arayüzleri tanımla, <span className="text-ink font-medium">C++</span> kodunu üret, test et.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-3xl border border-white/70 bg-white/60 backdrop-blur-xl p-7 space-y-4
                       shadow-[0_30px_80px_-30px_rgba(80,70,229,0.35)]"
          >
            <div className="space-y-1.5">
              <label htmlFor="username" className="block text-xs font-medium text-ink-soft">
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
              <label htmlFor="password" className="block text-xs font-medium text-ink-soft">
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
              <p className="text-sm text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="group w-full flex items-center justify-center gap-2 rounded-xl py-3 mt-2
                         bg-gradient-to-b from-brand to-brand-hover text-white text-sm font-medium
                         shadow-[0_8px_20px_-8px_rgba(80,70,229,0.7)] hover:brightness-110
                         disabled:opacity-60 transition"
            >
              {loading ? (
                <><Loader2 size={15} className="animate-spin" /> Giriş yapılıyor</>
              ) : (
                <>
                  Giriş yap
                  <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>
        </div>
      </main>

      <footer className="relative py-6 text-center text-xs text-ink-mute">
        Arayüz tanımlama ve kod üretim aracı
      </footer>
    </div>
  )
}
