interface Props {
  size?: 'sm' | 'xl'
}

/**
 * YAZIT kelime markası. "I" harfi bir yazı imleci olarak çizilir —
 * "yazıt" (kalıcı yazı) ile kod yazma fikrini birleştirir.
 */
export default function Logo({ size = 'sm' }: Props) {
  const xl = size === 'xl'
  return (
    <span
      role="img"
      aria-label="YAZIT"
      className={`inline-flex items-center font-semibold leading-none select-none text-fg
        ${xl ? 'text-5xl tracking-[0.22em]' : 'text-[15px] tracking-[0.2em]'}`}
    >
      <span aria-hidden>YAZ</span>
      <span
        aria-hidden
        className={`inline-block rounded-[2px] bg-accent
          ${xl ? 'w-[5px] h-[0.95em] mr-[0.22em] shadow-[0_0_24px_rgba(95,212,184,0.55)]' : 'w-[2.5px] h-[1em] mr-[0.2em]'}`}
      />
      <span aria-hidden className={xl ? '-mr-[0.22em]' : '-mr-[0.2em]'}>T</span>
    </span>
  )
}
