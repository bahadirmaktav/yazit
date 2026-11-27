import { Link } from 'react-router-dom'

interface Props {
  size?: 'sm' | 'md' | 'xl'
  /** Açık zemin üzerinde koyu metin */
  onLight?: boolean
  /** Verilirse logo bu adrese giden bağlantı olur (ör. "/projects"). */
  to?: string
  /** Kelime markasının sağında küçük sürüm etiketi (ör. "v0.1.0"). */
  showVersion?: boolean
}

const SIZES = {
  sm: 'text-[15px] tracking-[0.2em]',
  md: 'text-[22px] tracking-[0.24em]',
  xl: 'text-5xl tracking-[0.22em]',
}

const VERSION_SIZES = {
  sm: 'text-[10px]',
  md: 'text-[11px]',
  xl: 'text-sm',
}

/** YAZIT kelime markası — düz, büyük harfli, geniş aralıklı yazı. */
export default function Logo({ size = 'sm', onLight = false, to, showVersion = false }: Props) {
  const cls = `font-bold leading-none select-none ${SIZES[size]} ${onLight ? 'text-ink' : 'text-white'}`
  const mark = to ? (
    <Link to={to} title="Projelere dön" className={`${cls} hover:opacity-80 transition-opacity`}>
      YAZIT
    </Link>
  ) : (
    <span className={cls}>YAZIT</span>
  )
  if (!showVersion) return mark

  return (
    <span className="inline-flex items-baseline gap-1">
      {mark}
      <span
        title={`Yazit ${__APP_VERSION__}`}
        className={`font-mono font-medium leading-none select-none ${VERSION_SIZES[size]} ${onLight ? 'text-ink-mute' : 'text-white/55'}`}
      >
        v{__APP_VERSION__}
      </span>
    </span>
  )
}
