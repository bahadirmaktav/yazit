import { ReactNode, useEffect } from 'react'
import { X } from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** `night` yeni YAZIT sayfaları için; editör hâlâ eski `dark` tonunu kullanıyor. */
  tone?: 'dark' | 'night'
}

export default function Modal({ open, onClose, title, children, tone = 'dark' }: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const night = tone === 'night'

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center px-4
        ${night ? 'bg-black/50 backdrop-blur-sm' : 'bg-black/60'}`}
      onClick={onClose}
    >
      <div
        className={night
          ? 'bg-night-raised border border-night-edge rounded-2xl p-6 w-full max-w-md shadow-[0_40px_100px_-30px_rgba(0,0,0,0.8)]'
          : 'bg-surface-raised border border-surface-border rounded-xl p-6 w-full max-w-md shadow-xl'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className={`font-semibold ${night ? 'text-fg text-base' : 'text-white'}`}>{title}</h3>
          <button
            onClick={onClose}
            className={night
              ? 'text-fg-mute hover:text-fg transition-colors'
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
