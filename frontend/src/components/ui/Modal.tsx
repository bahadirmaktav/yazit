import { ReactNode, useEffect } from 'react'
import { X } from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** `light` yeni YAZIT sayfaları için; editör hâlâ eski `dark` tonunu kullanıyor. */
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
      role="dialog"
      className={`fixed inset-0 z-50 flex items-center justify-center px-4
        ${light ? 'bg-brand-deep/40 backdrop-blur-sm' : 'bg-black/60'}`}
      onClick={onClose}
    >
      <div
        className={light
          ? 'bg-white border border-edge rounded-2xl p-6 w-full max-w-md shadow-[0_40px_100px_-30px_rgba(30,27,75,0.45)]'
          : 'bg-surface-raised border border-surface-border rounded-xl p-6 w-full max-w-md shadow-xl'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className={`font-semibold ${light ? 'text-ink text-base' : 'text-white'}`}>{title}</h3>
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
