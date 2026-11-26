interface Props {
  size?: 'sm' | 'lg'
}

/** YAZIT kelime markası: koyu kare içinde "Y" + aralıklı harflerle ad. */
export default function Logo({ size = 'sm' }: Props) {
  const lg = size === 'lg'
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div
        className={`flex items-center justify-center rounded-lg bg-zinc-900 text-white font-semibold
          ${lg ? 'w-10 h-10 text-lg' : 'w-7 h-7 text-sm'}`}
      >
        Y
      </div>
      <span
        className={`font-semibold tracking-[0.25em] text-zinc-900
          ${lg ? 'text-xl' : 'text-sm'}`}
      >
        YAZIT
      </span>
    </div>
  )
}
