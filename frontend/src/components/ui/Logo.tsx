interface Props {
  size?: 'sm' | 'md' | 'xl'
  /** Açık zemin üzerinde koyu metin */
  onLight?: boolean
}

const SIZES = {
  sm: 'text-[15px] tracking-[0.2em]',
  md: 'text-[22px] tracking-[0.24em]',
  xl: 'text-5xl tracking-[0.22em]',
}

/** YAZIT kelime markası — düz, büyük harfli, geniş aralıklı yazı. */
export default function Logo({ size = 'sm', onLight = false }: Props) {
  return (
    <span
      className={`font-bold leading-none select-none ${SIZES[size]}
        ${onLight ? 'text-[#14151a]' : 'text-white'}`}
    >
      YAZIT
    </span>
  )
}
