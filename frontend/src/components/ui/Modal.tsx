import { ReactNode, useEffect } from 'react'
import { X } from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** `light` yeni minimalist sayfalar için; editör hâlâ `dark` kullanıyor. */
  tone?: 'dark' | 'light'
}

export default function Modal({ open, onClose, title, children, tone = 'dark' }: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const light = tone === 'light'

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center px-4
        ${light ? 'bg-ink/20 backdrop-blur-sm' : 'bg-black/60'}`}
      onClick={onClose}
    >
      <div
        className={light
          ? 'bg-white border border-line rounded-3xl p-7 w-full max-w-md shadow-[0_30px_80px_-30px_rgba(29,29,31,0.35)]'
          : 'bg-surface-raised border border-surface-border rounded-xl p-6 w-full max-w-md shadow-xl'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className={`font-semibold ${light ? 'text-ink text-lg font-display' : 'text-white'}`}>{title}</h3>
          <button
            onClick={onClose}
            className={light
              ? 'text-ink-mute hover:text-ink transition-colors'
              : 'text-slate-400 hover:text-white transition-colors'}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
