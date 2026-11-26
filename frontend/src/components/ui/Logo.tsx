interface Props {
  size?: 'sm' | 'xl'
}

/** YAZIT kelime markası — Space Grotesk, sonunda marka renginde nokta. */
export default function Logo({ size = 'sm' }: Props) {
  if (size === 'xl') {
    return (
      <span className="font-display font-bold text-6xl tracking-[-0.04em] leading-none select-none
                       bg-gradient-to-br from-ink via-ink to-brand bg-clip-text text-transparent">
        YAZIT<span className="text-brand">.</span>
      </span>
    )
  }
  return (
    <span className="font-display font-bold text-lg tracking-[-0.03em] text-ink select-none">
      YAZIT<span className="text-brand">.</span>
    </span>
  )
}
