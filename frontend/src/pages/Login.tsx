import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react'
import { authApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full h-11 bg-night-raised border border-night-edge rounded-lg px-3.5 text-sm text-fg ' +
  'placeholder-fg-mute focus:outline-none focus:border-accent/60 focus:ring-4 focus:ring-accent/10 transition'

const STEPS = [
  { n: '01', title: 'Tanımla', text: 'Bileşenleri, servisleri, mesajları ve tipleri görsel olarak modelle.' },
  { n: '02', title: 'Üret', text: 'Her bileşen için gönderici, alıcı ve derleme dosyalarını tek tıkla al.' },
  { n: '03', title: 'Test et', text: 'Karşı tarafı simüle eden senaryolarla gerçek bileşeni doğrula.' },
]

/** Sol paneldeki örnek arayüz tanımı — ürünün ne yaptığını gösteren küçük bir vitrin. */
function SpecPreview() {
  return (
    <div className="rounded-xl border border-night-edge bg-night-panel/80 backdrop-blur shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
      <div className="flex items-center gap-2 px-4 h-10 border-b border-night-edge">
        <span className="w-2.5 h-2.5 rounded-full bg-night-strong" />
        <span className="w-2.5 h-2.5 rounded-full bg-night-strong" />
        <span className="w-2.5 h-2.5 rounded-full bg-night-strong" />
        <span className="ml-3 font-mono text-[11px] text-fg-mute">RobotControl / Motion</span>
      </div>
      <pre className="px-5 py-4 font-mono text-[12.5px] leading-6 text-fg-soft overflow-hidden">
        <span className="text-fg-mute">interface</span> <span className="text-fg">Controller</span>
        <span className="text-accent"> ⇄ </span><span className="text-fg">Robot</span>{'\n'}
        <span className="text-fg-mute">service</span>   <span className="text-[#9aa8ff]">Motion</span>{'\n'}
        {'  '}<span className="text-accent">→</span> setVelocity(<span className="text-fg">linear</span>: float, <span className="text-fg">angular</span>: float){'\n'}
        {'  '}<span className="text-accent">→</span> setMode(<span className="text-fg">mode</span>: RobotMode){'\n'}
        {'  '}<span className="text-[#9aa8ff]">←</span> odometry(<span className="text-fg">pose</span>: Pose, <span className="text-fg">ts</span>: uint64){'\n'}
        {'  '}<span className="text-[#9aa8ff]">←</span> status(<span className="text-fg">battery</span>: uint8, <span className="text-fg">faults</span>: list&lt;Fault&gt;)
      </pre>
    </div>
  )
}

export default function Login() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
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
    <div className="min-h-screen bg-night text-fg grid lg:grid-cols-[1.1fr_1fr]">
      {/* Sol: ürün vitrini (geniş ekranlarda) */}
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden border-r border-night-edge px-14 py-12">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div
            className="absolute inset-0 opacity-60"
            style={{
              backgroundImage:
                'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px),' +
                'linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)',
              backgroundSize: '44px 44px',
              maskImage: 'radial-gradient(ellipse 80% 70% at 40% 45%, black, transparent)',
              WebkitMaskImage: 'radial-gradient(ellipse 80% 70% at 40% 45%, black, transparent)',
            }}
          />
          <div className="absolute -top-32 -left-24 w-[480px] h-[480px] rounded-full bg-accent/10 blur-[120px]" />
          <div className="absolute bottom-0 right-0 w-[420px] h-[420px] rounded-full bg-[#7c8cff]/10 blur-[120px]" />
        </div>

        <div className="relative">
          <Logo />
        </div>

        <div className="relative max-w-lg">
          <h2 className="text-[34px] leading-[1.15] font-semibold tracking-tight">
            Arayüzü bir kez tanımla.
            <br />
            <span className="text-fg-soft">Kodu üret, davranışı doğrula.</span>
          </h2>
          <div className="mt-10">
            <SpecPreview />
          </div>
          <ol className="mt-10 grid grid-cols-3 gap-6">
            {STEPS.map((s) => (
              <li key={s.n}>
                <span className="font-mono text-[11px] text-accent">{s.n}</span>
                <p className="mt-1.5 text-sm font-medium">{s.title}</p>
                <p className="mt-1 text-xs leading-5 text-fg-mute">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>

        <p className="relative text-xs text-fg-mute">Bileşenler arası haberleşme arayüzleri için tasarım ve kod üretim aracı</p>
      </aside>

      {/* Sağ: giriş formu */}
      <main className="relative flex flex-col items-center justify-center px-6 py-12">
        <div aria-hidden className="pointer-events-none absolute inset-0 lg:hidden">
          <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[520px] h-[420px] rounded-full bg-accent/10 blur-[120px]" />
        </div>

        <div className="relative w-full max-w-[360px]">
          <div className="lg:hidden mb-12 text-center">
            <Logo size="xl" />
          </div>

          <h1 className="text-2xl font-semibold tracking-tight">Tekrar hoş geldin</h1>
          <p className="mt-1.5 text-sm text-fg-soft">Çalışma alanına erişmek için giriş yap.</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div className="space-y-2">
              <label htmlFor="username" className="block text-[13px] font-medium text-fg-soft">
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

            <div className="space-y-2">
              <label htmlFor="password" className="block text-[13px] font-medium text-fg-soft">
                Parola
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className={`${inputClass} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  title={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-md text-fg-mute hover:text-fg transition-colors"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="text-[13px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="group w-full h-11 flex items-center justify-center gap-2 rounded-lg
                         bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold
                         shadow-[0_10px_30px_-12px_rgba(95,212,184,0.6)] disabled:opacity-60 transition"
            >
              {loading ? (
                <><Loader2 size={16} className="animate-spin" /> Giriş yapılıyor</>
              ) : (
                <>
                  Giriş yap
                  <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>

          <p className="mt-10 text-xs text-fg-mute">
            Hesabın yok mu? Yöneticinden bir kullanıcı oluşturmasını iste.
          </p>
        </div>
      </main>
    </div>
  )
}
