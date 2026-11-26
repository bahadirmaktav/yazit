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
        ${light ? 'bg-zinc-900/20 backdrop-blur-[2px]' : 'bg-black/60'}`}
      onClick={onClose}
    >
      <div
        className={light
          ? 'bg-white border border-zinc-200 rounded-2xl p-6 w-full max-w-md shadow-[0_20px_60px_-20px_rgba(0,0,0,0.25)]'
          : 'bg-surface-raised border border-surface-border rounded-xl p-6 w-full max-w-md shadow-xl'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className={`font-semibold ${light ? 'text-zinc-900 text-base' : 'text-white'}`}>{title}</h3>
          <button
            onClick={onClose}
            className={light
              ? 'text-zinc-400 hover:text-zinc-900 transition-colors'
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
