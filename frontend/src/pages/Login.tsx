import { FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Eye, EyeOff, Loader2 } from 'lucide-react'
import axios from 'axios'
import { authApi } from '../api/client'
import { useAuthStore } from '../store/authStore'
import Logo from '../components/ui/Logo'

const inputClass =
  'w-full h-11 bg-canvas border border-edge rounded-lg px-3.5 text-[15px] text-ink ' +
  'placeholder-[#9aa0ab] focus:outline-none focus:bg-white focus:border-brand-focus ' +
  'focus:ring-4 focus:ring-brand-focus/15 transition'

/* ------------------------------------------------------------------ */
/* Sol panel görseli: Tanımla → Üret → Test et                          */
/* ------------------------------------------------------------------ */

const card =
  'absolute w-[264px] h-[132px] rounded-2xl border border-white/15 bg-white/[0.07] backdrop-blur-md ' +
  'p-4 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.55)]'

function StepLabel({ n, title }: { n: number; title: string }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="w-5 h-5 rounded-full bg-mint text-mint-ink text-[11px] font-bold flex items-center justify-center">
        {n}
      </span>
      <span className="text-[13px] font-semibold text-white">{title}</span>
    </div>
  )
}

/** 1 — İki bileşen ve aralarındaki mesajlar */
function DefineCard() {
  return (
    <div className={card} style={{ left: 0, top: 0 }}>
      <StepLabel n={1} title="Tanımla" />
      <div className="flex items-center justify-between">
        <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[11px] font-medium text-white">
          Controller
        </span>
        <div className="flex-1 mx-2 space-y-1.5">
          <div className="flex items-center text-mint">
            <span className="flex-1 h-px bg-current" />
            <span className="text-[10px] leading-none">▶</span>
          </div>
          <div className="flex items-center text-[#b4b9ff]">
            <span className="text-[10px] leading-none">◀</span>
            <span className="flex-1 h-px bg-current" />
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[11px] font-medium text-white">
          Robot
        </span>
      </div>
      <div className="mt-3 flex gap-1.5 font-mono text-[10px]">
        <span className="px-1.5 py-0.5 rounded bg-mint/15 text-[#8be6d0]">setVelocity</span>
        <span className="px-1.5 py-0.5 rounded bg-[#b4b9ff]/15 text-[#c9ccff]">odometry</span>
      </div>
    </div>
  )
}

/** 2 — Üretilen dosyalar (dilden bağımsız soyut kod satırları) */
function GenerateCard() {
  const lines = [
    ['w-10 bg-[#b4b9ff]/70', 'w-24 bg-white/30'],
    ['w-4 bg-transparent', 'w-16 bg-mint/70', 'w-12 bg-white/25'],
    ['w-4 bg-transparent', 'w-20 bg-white/25', 'w-8 bg-[#f3c78c]/70'],
    ['w-6 bg-white/30'],
  ]
  return (
    <div className={card} style={{ left: 176, top: 168 }}>
      <StepLabel n={2} title="Üret" />
      <div className="flex gap-1 mb-2.5">
        {['Types', 'Service', 'Receiver'].map((f, i) => (
          <span
            key={f}
            className={`px-1.5 py-0.5 rounded font-mono text-[10px]
              ${i === 1 ? 'bg-white/15 text-white' : 'text-white/50'}`}
          >
            {f}
          </span>
        ))}
      </div>
      <div className="space-y-1.5">
        {lines.map((l, i) => (
          <div key={i} className="flex gap-1.5">
            {l.map((c, j) => <span key={j} className={`h-1.5 rounded-full ${c}`} />)}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 3 — Senaryo adımlarının sonucu */
function TestCard() {
  const rows = [
    ['IN', 'setMode'],
    ['OUT', 'odometry'],
  ]
  return (
    <div className={card} style={{ left: 0, top: 336 }}>
      <StepLabel n={3} title="Test et" />
      <div className="space-y-1.5">
        {rows.map(([dir, msg]) => (
          <div key={msg} className="flex items-center gap-2 text-[11px]">
            <span className="w-8 font-mono text-[10px] text-white/50">{dir}</span>
            <span className="flex-1 font-mono text-white/85">{msg}</span>
            <span className="w-4 h-4 rounded-full bg-mint text-mint-ink flex items-center justify-center">
              <Check size={10} strokeWidth={3} />
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
          <span className="block h-full w-full rounded-full bg-mint" />
        </span>
        <span className="text-[10px] text-white/60">2/2 başarılı</span>
      </div>
    </div>
  )
}

function StagesVisual() {
  return (
    <div className="relative w-[440px] h-[468px]">
      {/* Adımları birbirine bağlayan kesikli akış çizgisi */}
      <svg className="absolute inset-0" width="440" height="468" fill="none" aria-hidden>
        <path
          d="M200 132 C 200 152, 300 146, 300 168"
          stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" strokeDasharray="4 5"
        />
        <path
          d="M260 300 C 260 322, 150 314, 150 336"
          stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" strokeDasharray="4 5"
        />
        <circle cx="300" cy="168" r="3" fill="#5fd4b8" />
        <circle cx="150" cy="336" r="3" fill="#5fd4b8" />
      </svg>
      <DefineCard />
      <GenerateCard />
      <TestCard />
    </div>
  )
}

/* ------------------------------------------------------------------ */

const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/
const PASSWORD_MIN = 8

/** Backend hata cevabını okunur metne çevirir (FastAPI 422 detail listesi dahil). */
function errorMessage(err: unknown, fallback: string): string {
  if (!axios.isAxiosError(err)) return fallback
  const detail = err.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg).replace(/^Value error, /, '')
  return fallback
}

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [registrationEnabled, setRegistrationEnabled] = useState(false)
  const [password2, setPassword2] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const setToken = useAuthStore((s) => s.setToken)
  const navigate = useNavigate()

  useEffect(() => {
    authApi.config().then((r) => setRegistrationEnabled(r.data.registration_enabled)).catch(() => {})
  }, [])

  const isRegister = mode === 'register'

  const switchMode = (next: 'login' | 'register') => {
    setMode(next)
    setError('')
    setPassword('')
    setPassword2('')
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (isRegister) {
      if (!USERNAME_RE.test(username.trim())) {
        setError('Kullanıcı adı 3–32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi içerebilir.')
        return
      }
      if (password.length < PASSWORD_MIN) {
        setError(`Parola en az ${PASSWORD_MIN} karakter olmalı.`)
        return
      }
      if (password !== password2) {
        setError('Parolalar eşleşmiyor.')
        return
      }
    }
    setLoading(true)
    try {
      const res = isRegister
        ? await authApi.register(username.trim(), password)
        : await authApi.login(username, password)
      setToken(res.data.access_token)
      navigate('/projects')
    } catch (err) {
      setError(isRegister
        ? errorMessage(err, 'Hesap oluşturulamadı.')
        : 'Kullanıcı adı veya parola hatalı.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-white">
      {/* Sol: renkli panel + 3 aşama görseli */}
      <aside
        className="relative hidden lg:flex flex-col overflow-hidden px-14 py-12 text-white
                   bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_55%,#22406e_100%)]"
      >
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -top-24 -right-24 w-[420px] h-[420px] rounded-full bg-mint/20 blur-[110px]" />
          <div className="absolute -bottom-32 -left-20 w-[420px] h-[420px] rounded-full bg-[#8b5cf6]/25 blur-[120px]" />
          <div
            className="absolute inset-0 opacity-50"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.14) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
              maskImage: 'radial-gradient(ellipse 70% 60% at 50% 45%, black, transparent)',
              WebkitMaskImage: 'radial-gradient(ellipse 70% 60% at 50% 45%, black, transparent)',
            }}
          />
        </div>

        <div className="relative">
          <Logo size="md" />
        </div>

        <div className="relative flex-1 flex flex-col items-center justify-center py-10">
          <StagesVisual />
          <div className="mt-12 text-center max-w-md">
            <h2 className="text-[26px] leading-snug font-semibold tracking-tight">
              Arayüzü tanımla, kodu üret,
              <br />
              davranışı test et.
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/65">
              Bileşenler arası haberleşmeyi tek bir yerde modelle; üretilen kodu
              gerçek bileşen üzerinde senaryolarla doğrula.
            </p>
          </div>
        </div>
      </aside>

      {/* Sağ: beyaz giriş alanı */}
      <main className="flex flex-col px-6 sm:px-12 py-10 text-ink">
        <div className="lg:hidden">
          <Logo size="md" onLight />
        </div>

        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-[380px]">
            <h1 className="text-[28px] font-semibold tracking-tight">{isRegister ? 'Hesap oluştur' : 'Giriş yap'}</h1>
            <p className="mt-2 text-[15px] text-ink-soft">
              {isRegister
                ? 'Bir kullanıcı adı ve parola seç; hemen çalışmaya başlayabilirsin.'
                : 'Çalışma alanına devam etmek için bilgilerini gir.'}
            </p>

            <form onSubmit={handleSubmit} className="mt-9 space-y-5">
              <div className="space-y-2">
                <label htmlFor="username" className="block text-sm font-medium text-[#2a2e37]">
                  Kullanıcı adı
                </label>
                <input
                  id="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="kullanici.adi"
                  required
                  autoFocus
                  autoComplete="username"
                  className={inputClass}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="password" className="block text-sm font-medium text-[#2a2e37]">
                  Parola
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    className={`${inputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    title={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-md text-ink-mute hover:text-ink transition-colors"
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              {isRegister && (
                <div className="space-y-2">
                  <label htmlFor="password2" className="block text-sm font-medium text-[#2a2e37]">
                    Parola (tekrar)
                  </label>
                  <input
                    id="password2"
                    type={showPassword ? 'text' : 'password'}
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    placeholder="••••••••"
                    required
                    autoComplete="new-password"
                    className={inputClass}
                  />
                  <p className="text-xs text-ink-mute">En az {PASSWORD_MIN} karakter.</p>
                </div>
              )}

              {error && (
                <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2.5">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="group w-full h-11 flex items-center justify-center gap-2 rounded-lg
                           bg-brand hover:bg-brand-hover text-white text-[15px] font-semibold
                           shadow-[0_10px_24px_-12px_rgba(46,42,120,0.8)] disabled:opacity-60 transition"
              >
                {loading ? (
                  <><Loader2 size={16} className="animate-spin" /> {isRegister ? 'Hesap oluşturuluyor' : 'Giriş yapılıyor'}</>
                ) : (
                  <>
                    {isRegister ? 'Hesap oluştur' : 'Giriş yap'}
                    <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                  </>
                )}
              </button>
            </form>

            <p className="mt-8 text-sm text-[#7a808c]">
              {isRegister ? (
                <>
                  Zaten hesabın var mı?{' '}
                  <button type="button" onClick={() => switchMode('login')} className="font-medium text-brand hover:underline">
                    Giriş yap
                  </button>
                </>
              ) : registrationEnabled ? (
                <>
                  Hesabın yok mu?{' '}
                  <button type="button" onClick={() => switchMode('register')} className="font-medium text-brand hover:underline">
                    Hesap oluştur
                  </button>
                </>
              ) : (
                'Hesabın yok mu? Yöneticinden bir kullanıcı oluşturmasını iste.'
              )}
            </p>
          </div>
        </div>

        <p className="text-xs text-[#9aa0ab] text-center lg:text-left">
          YAZIT · Arayüz tanımlama ve kod üretim aracı
        </p>
      </main>
    </div>
  )
}
