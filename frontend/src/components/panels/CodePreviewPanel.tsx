import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CircleAlert, Download, Loader2 } from 'lucide-react'
import type { CodePreview, Component, ProjectRelease } from '../../api/types'
import { formatVersionDate } from '../../lib/versionStatus'
import { btnPrimary, sectionLabel } from '../ui/styles'
import { highlightLines } from '../../lib/highlight'
import FileIcon, { fileKind } from './FileIcon'

const MIN_TREE_WIDTH = 140
/** Kod alanında en az bu kadar yer kalır. */
const MIN_CODE_WIDTH = 240

interface Props {
  component: Component
  /** null: yükleniyor ya da hata */
  preview: CodePreview | null
  error: string
  releases: ProjectRelease[]
  /** null → güncel halden üretim */
  releaseId: number | null
  onReleaseChange: (id: number | null) => void
  onDownload: () => void
}

function fileLabel(fullPath: string, componentName: string): string {
  const prefix = `${componentName}/`
  return fullPath.startsWith(prefix) ? fullPath.slice(prefix.length) : fullPath
}

export default function CodePreviewPanel({
  component, preview, error, releases, releaseId, onReleaseChange, onDownload,
}: Props) {
  const files = useMemo(() => preview?.files ?? [], [preview])
  const [selected, setSelected] = useState<string>(files[0]?.name ?? '')
  // Kaynak değişince seçili dosya yeni listede yoksa ilk dosyaya dön
  useEffect(() => {
    if (files.length > 0 && !files.some((f) => f.name === selected)) setSelected(files[0].name)
  }, [files, selected])
  const current = files.find((f) => f.name === selected)
  const drafts = preview?.interfaces.filter((i) => i.draft) ?? []
  const lines = useMemo(() => (current ? highlightLines(current.name, current.content) : []), [current])

  // Dosya listesi ile kod arasındaki ayırıcı sürüklenebilir
  const [treeWidth, setTreeWidth] = useState(208)
  const bodyRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; w: number } | null>(null)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!drag.current) return
      const max = (bodyRef.current?.clientWidth ?? 800) - MIN_CODE_WIDTH
      setTreeWidth(Math.max(MIN_TREE_WIDTH, Math.min(max, drag.current.w + e.clientX - drag.current.x)))
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [])
  const startDrag = (e: React.MouseEvent) => {
    drag.current = { x: e.clientX, w: treeWidth }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    e.preventDefault()
  }

  return (
    <div className="flex flex-col h-full overflow-hidden bg-white">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-edge flex-shrink-0">
        <div className="min-w-0">
          <p className={sectionLabel}>Üretilen kod</p>
          <h3 className="mt-0.5 font-semibold text-ink text-sm truncate">
            {component.name}
            <span className="ml-2 font-normal text-ink-mute">{files.length} dosya</span>
          </h3>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <select
            value={releaseId ?? ''}
            onChange={(e) => onReleaseChange(e.target.value ? Number(e.target.value) : null)}
            title="Kodun hangi arayüz versiyonlarından üretileceği"
            className="h-8 rounded-lg border border-edge bg-white px-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-brand-focus/30"
          >
            <option value="">Kaynak: güncel hal</option>
            {releases.map((r) => <option key={r.id} value={r.id}>Sürüm: {r.name}</option>)}
          </select>
          <button onClick={onDownload} disabled={!preview} className={`${btnPrimary} h-8 px-3 text-xs`}>
            <Download size={13} /> ZIP indir
          </button>
        </div>
      </div>

      {/* Gömülen arayüz versiyonları */}
      {preview && (preview.interfaces.length > 0 || preview.skipped.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 border-b border-edge bg-canvas/40 flex-shrink-0">
          <span className="text-[11px] text-ink-mute mr-1">Gömülen versiyonlar</span>
          {preview.interfaces.map((i) => (
            <span
              key={i.interface_id}
              title={`${i.name} · hash ${i.contract_hash.slice(0, 12)}…${i.draft ? ' · kaydedilmemiş değişikliklerden üretildi (kInterfaceVersion = 0)' : ''}`}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px]
                ${i.draft ? 'bg-amber-50 text-amber-800 border-amber-200/70' : 'bg-white text-ink border-edge'}`}
            >
              <span className="font-medium">{i.name}</span>
              <span className="font-mono">{i.draft ? 'taslak' : `v${i.version}`}</span>
              {!i.draft && i.version_date && <span className="text-ink-mute">· {formatVersionDate(i.version_date)}</span>}
            </span>
          ))}
          {preview.skipped.length > 0 && (
            <span className="text-[11px] text-ink-mute" title="Bu arayüzler seçili sürümde olmadığı için koda girmedi">
              · sürümde yok: {preview.skipped.join(', ')}
            </span>
          )}
          {drafts.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
              <AlertTriangle size={12} /> Taslak arayüzler versiyon 0 ile gömülür; dağıtmadan önce versiyon kaydet.
            </span>
          )}
        </div>
      )}

      {error && (
        <div className="m-4 flex gap-2 rounded-lg border border-rose-200/70 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <CircleAlert size={15} className="flex-shrink-0 mt-0.5" /> {error}
        </div>
      )}
      {!preview && !error && (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-soft">
          <Loader2 size={15} className="animate-spin" /> Kod üretiliyor…
        </div>
      )}

      {/* Body: file tree + code viewer */}
      <div ref={bodyRef} className={`flex flex-1 overflow-hidden ${preview ? '' : 'hidden'}`}>
        {/* File tree */}
        <div className="flex-shrink-0 bg-canvas/60 overflow-y-auto p-2 space-y-0.5" style={{ width: treeWidth, maxWidth: `calc(100% - ${MIN_CODE_WIDTH}px)` }}>
          {files.length === 0 ? (
            <p className="text-xs text-ink-mute px-2 py-1">Dosya bulunamadı.</p>
          ) : (
            files.map((f) => {
              const label = fileLabel(f.name, component.name)
              const isSelected = f.name === selected
              return (
                <button
                  key={f.name}
                  onClick={() => setSelected(f.name)}
                  title={`${label} — ${fileKind(label)}`}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors
                    ${isSelected
                      ? 'bg-white border border-edge shadow-sm'
                      : 'border border-transparent hover:bg-white/70'}`}
                >
                  <FileIcon name={label} />
                  <span className={`text-xs font-mono truncate ${isSelected ? 'text-ink font-medium' : 'text-ink-soft'}`}>
                    {label}
                  </span>
                </button>
              )
            })
          )}
        </div>

        {/* Sürüklenebilir ayırıcı */}
        <div className="relative w-px bg-edge flex-shrink-0 group">
          <div
            onMouseDown={startDrag}
            onDoubleClick={() => setTreeWidth(208)}
            title="Sürükle · çift tıkla: varsayılan genişlik"
            className="absolute inset-y-0 -left-1 -right-1 z-20 cursor-col-resize group-hover:bg-brand-focus/30 transition-colors"
          />
        </div>

        {/* Code viewer */}
        <div className="flex-1 min-w-0 overflow-auto bg-white">
          {current ? (
            <table className="code-hl w-full border-collapse text-[12.5px] leading-[1.6] font-mono">
              <tbody>
                {lines.map((line, i) => (
                  <tr key={i} className="hover:bg-brand-focus/[0.04]">
                    <td
                      className="select-none text-right pr-4 pl-3 text-[#b4b8c2] w-10 align-top"
                      style={{ minWidth: '2.75rem' }}
                    >
                      {i + 1}
                    </td>
                    <td
                      className="text-[#1f2330] pr-4 whitespace-pre align-top"
                      dangerouslySetInnerHTML={{ __html: line || ' ' }}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="flex items-center justify-center h-full">
              <p className="text-ink-mute text-sm">Soldan bir dosya seç.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
