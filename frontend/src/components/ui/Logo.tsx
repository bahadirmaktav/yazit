interface Props {
  size?: 'sm' | 'md' | 'xl'
  /** Açık zemin üzerinde koyu metin */
  onLight?: boolean
}

/**
 * YAZIT kelime markası. "I" harfi bir yazı imleci olarak çizilir —
 * "yazıt" (kalıcı yazı) ile kod yazma fikrini birleştirir.
 */
export default function Logo({ size = 'sm', onLight = false }: Props) {
  const xl = size === 'xl'
  const md = size === 'md'
  return (
    <span
      role="img"
      aria-label="YAZIT"
      className={`inline-flex items-center font-semibold leading-none select-none
        ${onLight ? 'text-[#14151a]' : 'text-fg'}
        ${xl ? 'text-5xl tracking-[0.22em]' : md ? 'text-[26px] tracking-[0.22em]' : 'text-[15px] tracking-[0.2em]'}`}
    >
      <span aria-hidden>YAZ</span>
      <span
        aria-hidden
        className={`inline-block rounded-[2px] ${onLight ? 'bg-[#4f46e5]' : 'bg-accent'}
          ${xl ? 'w-[5px] h-[0.95em] mr-[0.22em]' : md ? 'w-[3.5px] h-[0.95em] mr-[0.22em]' : 'w-[2.5px] h-[1em] mr-[0.2em]'}`}
      />
      <span aria-hidden className={xl || md ? '-mr-[0.22em]' : '-mr-[0.2em]'}>T</span>
    </span>
  )
}
