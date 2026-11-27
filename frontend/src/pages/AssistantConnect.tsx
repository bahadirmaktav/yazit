import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, Bot, Check, Copy, Download, Eye, KeyRound, Lock, Plus, Trash2,
} from 'lucide-react'
import { apiErrorMessage, mcpApi, tokensApi } from '../api/client'
import type { ApiToken, ApiTokenCreated, McpInfo } from '../api/types'
import Logo from '../components/ui/Logo'
import { btnDanger, btnGhost, btnPrimary, inputCls, labelCls, sectionLabel, segment, segmentGroup } from '../components/ui/styles'
import {
  MCP_CLIENTS, apiBaseUrl, defaultZipPath, detectOs, packageUrl, setupSnippet,
  type McpClient, type McpInstall, type McpOs,
} from '../lib/mcpConfig'

const TOKEN_PLACEHOLDER = '<TOKEN>'

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

function CopyButton({ text, label = 'Kopyala', onDark = false }: { text: string; label?: string; onDark?: boolean }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      window.setTimeout(() => setDone(false), 1500)
    } catch {
      window.prompt('Kopyala:', text)
    }
  }
  return (
    <button
      onClick={copy}
      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors ${
        onDark ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15' : 'bg-white border border-edge text-ink-soft hover:text-ink'
      }`}
    >
      {done ? <Check size={13} /> : <Copy size={13} />} {done ? 'Kopyalandı' : label}
    </button>
  )
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  a.click()
  URL.revokeObjectURL(url)
}

function Step({ n, title, children, aside }: { n: number; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-edge bg-white shadow-[0_18px_40px_-30px_rgba(30,27,75,0.35)]">
      <header className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 min-h-14 border-b border-edge">
        <div className="flex items-center gap-3">
          <span className="w-7 h-7 rounded-full bg-brand text-white text-xs font-semibold flex items-center justify-center">{n}</span>
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        </div>
        {aside}
      </header>
      <div className="p-6">{children}</div>
    </section>
  )
}

export default function AssistantConnect() {
  const [tokens, setTokens] = useState<ApiToken[]>([])
  const [info, setInfo] = useState<McpInfo | null>(null)
  const [name, setName] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<ApiTokenCreated | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null)

  const [client, setClient] = useState<McpClient>('claude-code')
  const [os, setOs] = useState<McpOs>(detectOs)
  const [install, setInstall] = useState<McpInstall>('npx')
  const [zipPath, setZipPath] = useState(() => defaultZipPath(detectOs()))

  useEffect(() => {
    tokensApi.list().then((r) => setTokens(r.data)).catch(() => {})
    mcpApi.info().then((r) => setInfo(r.data)).catch(() => setInfo({ available: false, version: null }))
  }, [])

  const createToken = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await tokensApi.create(name.trim(), readOnly)
      setCreated(r.data)
      setTokens((ts) => [r.data, ...ts])
      setName('')
      setReadOnly(false)
    } catch (e) {
      setError(apiErrorMessage(e, 'Token oluşturulamadı'))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: number) => {
    try {
      await tokensApi.revoke(id)
      setTokens((ts) => ts.filter((t) => t.id !== id))
      if (created?.id === id) setCreated(null)
    } catch (e) {
      setError(apiErrorMessage(e, 'Token iptal edilemedi'))
    } finally {
      setConfirmRevoke(null)
    }
  }

  const changeOs = (next: McpOs) => {
    if (zipPath === defaultZipPath(os)) setZipPath(defaultZipPath(next))
    setOs(next)
  }

  const snippet = useMemo(
    () => setupSnippet(client, { apiUrl: apiBaseUrl(), token: created?.token ?? TOKEN_PLACEHOLDER, os, install, zipPath }),
    [client, created, os, install, zipPath],
  )
  const clientMeta = MCP_CLIENTS.find((c) => c.id === client)!

  return (
    <div className="min-h-screen bg-canvas">
      <section className="relative overflow-hidden text-white bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_55%,#22406e_100%)]">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -top-32 right-[10%] w-[420px] h-[420px] rounded-full bg-mint/20 blur-[110px]" />
          <div className="absolute -bottom-40 -left-20 w-[420px] h-[420px] rounded-full bg-[#8b5cf6]/25 blur-[120px]" />
        </div>
        <div className="relative max-w-4xl mx-auto px-6">
          <header className="h-16 flex items-center justify-between">
            <Logo size="md" to="/projects" />
            <Link to="/projects" className="inline-flex items-center gap-1.5 text-sm text-white/75 hover:text-white transition-colors">
              <ArrowLeft size={15} /> Projeler
            </Link>
          </header>
          <div className="pt-8 pb-10 flex items-start gap-4">
            <span className="w-12 h-12 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center flex-shrink-0">
              <Bot size={24} className="text-mint" />
            </span>
            <div>
              <h1 className="text-[28px] font-semibold tracking-tight">Asistana bağla</h1>
              <p className="mt-2 text-[15px] text-white/65 max-w-2xl">
                Claude Code, OpenCode, Claude Desktop ya da Cursor; Yazit projelerini okuyabilir, arayüzlere taslak
                olarak mesaj ve tip ekleyebilir, test senaryosu yazabilir. Versiyonu kaydetmek her zaman sende kalır.
              </p>
            </div>
          </div>
        </div>
      </section>

      <main className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        {info && !info.available && (
          <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertTriangle size={18} className="flex-shrink-0 mt-0.5" />
            <div>
              MCP paketi bu sunucuda henüz derlenmemiş; kurulum adresi çalışmayacak. Yöneticiden
              <code className="mx-1 font-mono text-[12px]">mcp-server/</code> içinde
              <code className="mx-1 font-mono text-[12px]">npm run build</code> çalıştırmasını iste.
            </div>
          </div>
        )}

        <Step n={1} title="Erişim token'ı oluştur">
          <p className="text-sm text-ink-soft mb-4">
            Asistan Yazit'e bu token'la, senin yetkilerinle bağlanır. Her cihaz ya da istemci için ayrı token oluştur;
            artık kullanmadığını iptal et.
          </p>
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <label className={labelCls}>Token adı</label>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) createToken() }}
                placeholder="ör. İş laptopu – OpenCode"
                maxLength={80}
              />
            </div>
            <label className="flex items-center gap-2 h-10 text-sm text-ink-soft select-none cursor-pointer">
              <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} className="accent-brand w-4 h-4" />
              Salt-okunur
            </label>
            <button className={btnPrimary + ' h-10'} disabled={!name.trim() || busy} onClick={createToken}>
              <Plus size={15} /> Oluştur
            </button>
          </div>
          {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

          {created && (
            <div className="mt-5 rounded-xl p-4 text-white bg-[linear-gradient(150deg,#1e1b4b_0%,#2e2a78_100%)]">
              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="text-sm font-medium flex items-center gap-2"><KeyRound size={15} className="text-mint" /> {created.name}</span>
                <CopyButton text={created.token} onDark />
              </div>
              <code className="block font-mono text-[13px] break-all bg-black/25 rounded-lg px-3 py-2">{created.token}</code>
              <p className="mt-2 text-xs text-white/65">
                Bu değer yalnızca şimdi gösterilir. Aşağıdaki kurulum metnine otomatik eklendi.
              </p>
            </div>
          )}

          {tokens.length > 0 && (
            <div className="mt-6">
              <div className={sectionLabel + ' mb-2'}>Token'ların</div>
              <ul className="divide-y divide-edge border border-edge rounded-xl overflow-hidden">
                {tokens.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 px-4 py-3 bg-white">
                    <KeyRound size={15} className="text-ink-mute flex-shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm text-ink">
                        <span className="font-medium truncate">{t.name}</span>
                        {t.read_only
                          ? <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700"><Eye size={11} /> Salt-okunur</span>
                          : <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700"><Lock size={11} /> Tam</span>}
                      </div>
                      <div className="text-xs text-ink-mute mt-0.5">
                        <span className="font-mono">{t.prefix}…</span> · oluşturuldu {fmtDate(t.created_at)} · son kullanım {fmtDate(t.last_used_at)}
                      </div>
                    </div>
                    {confirmRevoke === t.id ? (
                      <div className="flex items-center gap-1">
                        <button className={btnGhost + ' h-8'} onClick={() => setConfirmRevoke(null)}>Vazgeç</button>
                        <button className={btnDanger + ' h-8 px-3'} onClick={() => revoke(t.id)}>İptal et</button>
                      </div>
                    ) : (
                      <button
                        title="Token'ı iptal et"
                        onClick={() => setConfirmRevoke(t.id)}
                        className="p-1.5 rounded-md text-ink-mute hover:text-rose-600 hover:bg-rose-50 transition"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Step>

        <Step
          n={2}
          title="İstemcine ekle"
          aside={(
            <div className={segmentGroup + ' w-full sm:w-56'}>
              <button className={segment(os === 'windows')} onClick={() => changeOs('windows')}>Windows</button>
              <button className={segment(os === 'unix')} onClick={() => changeOs('unix')}>macOS / Linux</button>
            </div>
          )}
        >
          <div className="flex flex-wrap gap-1 border-b border-edge mb-4">
            {MCP_CLIENTS.map((c) => (
              <button
                key={c.id}
                onClick={() => setClient(c.id)}
                className={`h-9 px-3.5 -mb-px text-sm font-medium border-b-2 transition-colors ${
                  client === c.id ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 mb-2">
            <span className="text-xs text-ink-mute">{clientMeta.where}</span>
            <div className="flex items-center gap-2">
              {snippet.filename && (
                <button
                  onClick={() => download(snippet.filename!, snippet.text)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-white border border-edge text-ink-soft hover:text-ink transition-colors"
                >
                  <Download size={13} /> {snippet.filename}
                </button>
              )}
              <CopyButton text={snippet.text} />
            </div>
          </div>
          <pre className={`rounded-xl bg-[#14122e] text-[#e6e4ff] font-mono text-[12.5px] leading-relaxed p-4 overflow-x-auto ${
            snippet.filename ? 'whitespace-pre' : 'whitespace-pre-wrap break-all'}`}>
            {snippet.text}
          </pre>
          {!created && (
            <p className="mt-2 text-xs text-amber-700">
              <span className="font-mono">{TOKEN_PLACEHOLDER}</span> yerine 1. adımda oluşturduğun token'ı yaz ya da yeni bir token oluştur; otomatik eklenir.
            </p>
          )}
          {client !== 'claude-code' && (
            <p className="mt-2 text-xs text-ink-mute">
              Dosyada başka sunucular varsa yalnızca <span className="font-mono">yazit</span> girdisini mevcut
              {client === 'opencode' ? ' "mcp"' : ' "mcpServers"'} bölümüne ekle. Token düz metin olarak durur; dosyayı paylaşma
              {client === 'opencode' && <> (proje köküne koyacaksan <span className="font-mono">{'"{env:YAZIT_TOKEN}"'}</span> kullan)</>}.
            </p>
          )}

          <div className="mt-5 rounded-xl bg-canvas border border-edge px-4 py-3 text-sm text-ink-soft">
            {install === 'npx' ? (
              <>
                Ayrıca bir şey kurmana gerek yok: asistan oturumu açıldığında paket
                <code className="mx-1 font-mono text-[12px] text-ink break-all">{packageUrl('tgz')}</code>
                adresinden indirilir ve kendiliğinden çalışır, oturum kapanınca durur. Node.js 18+ gerekir.
              </>
            ) : (
              <>
                ZIP'i indirip bir klasöre aç ve <span className="font-mono">yazit-mcp.js</span> dosyasının tam yolunu aşağıya yaz.
                Bu yolda paket kendiliğinden güncellenmez; Yazit güncellendiğinde ZIP'i yeniden indir. Node.js 18+ gerekir.
                <div className="mt-3 flex flex-col sm:flex-row gap-2">
                  <input className={inputCls + ' bg-white font-mono'} value={zipPath} onChange={(e) => setZipPath(e.target.value)} />
                  <a href={packageUrl('zip')} className={btnPrimary + ' h-10 flex-shrink-0'} download>
                    <Download size={15} /> ZIP'i indir
                  </a>
                </div>
              </>
            )}
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-ink-mute">
            <button className="underline underline-offset-2 hover:text-ink" onClick={() => setInstall(install === 'npx' ? 'zip' : 'npx')}>
              {install === 'npx' ? 'npx kullanamıyor musun? Elle kur (ZIP)' : 'Otomatik kuruluma (npx) dön'}
            </button>
            {info?.version && <span>yazit-mcp {info.version}</span>}
          </div>
        </Step>

        <Step n={3} title="Dene">
          <p className="text-sm text-ink-soft">
            İstemciyi yeniden başlat ve asistana örneğin şunu sor:
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {[
              'Yazit\'teki projelerimi listele.',
              'RobotControl projesinde Controller\'ın Robot\'a gönderdiği mesajları özetle.',
              'Controller için üretilen Receiver arayüzünü implemente eden bir sınıf yaz.',
              'MotionService\'e setSpeed(speed: float) mesajı ekle ve doğrulama sonucunu söyle.',
            ].map((q) => (
              <li key={q} className="flex items-start gap-2 text-ink">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-mint flex-shrink-0" /> {q}
              </li>
            ))}
          </ul>
        </Step>
      </main>
    </div>
  )
}
