import { Link } from 'react-router-dom'

interface Props {
  size?: 'sm' | 'md' | 'xl'
  /** Açık zemin üzerinde koyu metin */
  onLight?: boolean
  /** Verilirse logo bu adrese giden bağlantı olur (ör. "/projects"). */
  to?: string
}

const SIZES = {
  sm: 'text-[15px] tracking-[0.2em]',
  md: 'text-[22px] tracking-[0.24em]',
  xl: 'text-5xl tracking-[0.22em]',
}

/** YAZIT kelime markası — düz, büyük harfli, geniş aralıklı yazı. */
export default function Logo({ size = 'sm', onLight = false, to }: Props) {
  const cls = `font-bold leading-none select-none ${SIZES[size]} ${onLight ? 'text-ink' : 'text-white'}`
  if (to) {
    return (
      <Link to={to} title="Projelere dön" className={`${cls} hover:opacity-80 transition-opacity`}>
        YAZIT
      </Link>
    )
  }
  return <span className={cls}>YAZIT</span>
}
